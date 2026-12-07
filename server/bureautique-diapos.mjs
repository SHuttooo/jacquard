// Présentations MISES EN PAGE (01/12/2026, après l'oral d'anglais raté : Pandoc + modèle PowerPoint vide = fond blanc,
// titre noir centré, petites images perdues). Format de travail : « nom.diapos.yaml » (ou .diapos.json) — un thème, puis
// une liste de diapos qui choisissent chacune une MISE EN PAGE dessinée ici (titre, section, points, chiffres, image,
// image_texte, comparaison, tableau, citation, etapes, questions, libre). Jacquard calcule les positions (pouces, 16:9),
// ajuste la taille des textes pour qu'ils tiennent, et rend la liste des CONTRÔLES (débordement, trop de texte, image
// floue ou introuvable, contraste, monotonie) que l'agent doit corriger avant de dire « fait ».
// Sortie : le même « modèle disposé » que bureautique-pptx.mjs (aperçu, PDF, pptx), enrichi de formes et de tableaux.
import { runsDepuisMd } from './bureautique-docx.mjs';

export const L = 13.333, H = 7.5;
const M = 0.6;                 // marge latérale
const HAUT = 1.6;              // début de la zone de contenu (sous le titre)
const BAS = 6.85;              // fin de la zone de contenu (au-dessus du pied)
// Tailles écrites pour une diapo de 10 pouces de large (habitudes PowerPoint 16:9 « standard ») : × 1,33 sur 13,33 pouces.
const K = L / 10;

// ---------- Thèmes ----------
// sombre : fond des diapos de titre, de section et de fin ; doux : fond des panneaux ; accent : titres et chiffres ;
// accent2 : touches (numéros, petite marque, mot clé). Couleurs en hexadécimal sans #.
export const THEMES = {
  marine:   { fond: 'FFFFFF', texte: '1E293B', discret: '64748B', accent: '1F3A5F', accent2: 'E07A3F', doux: 'EEF2F6', sombre: '14233A', sur_sombre: 'FFFFFF', discret_sombre: 'B8C4D4' },
  ardoise:  { fond: 'FFFFFF', texte: '22272E', discret: '6B7280', accent: '0F766E', accent2: 'F59E0B', doux: 'EEF3F2', sombre: '1F2933', sur_sombre: 'FFFFFF', discret_sombre: 'B6C2C0' },
  foret:    { fond: 'FFFFFF', texte: '1F2A24', discret: '66746B', accent: '1F4D3A', accent2: 'D9A441', doux: 'EEF3EF', sombre: '17352A', sur_sombre: 'FFFFFF', discret_sombre: 'B9CBBF' },
  bordeaux: { fond: 'FFFFFF', texte: '2A1E22', discret: '74666A', accent: '6B1E2E', accent2: 'C9A227', doux: 'F5EFF0', sombre: '3A1219', sur_sombre: 'FFFFFF', discret_sombre: 'D7C3C7' },
  proprio: { fond: 'FBFAF7', texte: '1F2937', discret: '6B7280', accent: '1F3864', accent2: 'C0392B', doux: 'EEF1F6', sombre: '1F3864', sur_sombre: 'FFFFFF', discret_sombre: 'C7D0E0' },
  sobre:    { fond: 'FFFFFF', texte: '1A1A1A', discret: '6B6B6B', accent: '1A1A1A', accent2: '2563EB', doux: 'F2F2F2', sombre: '1A1A1A', sur_sombre: 'FFFFFF', discret_sombre: 'BDBDBD' },
  nuit:     { fond: '111827', texte: 'F3F4F6', discret: '9CA3AF', accent: '93C5FD', accent2: 'FBBF24', doux: '1F2937', sombre: '0B1220', sur_sombre: 'FFFFFF', discret_sombre: '9CA3AF' },
};
const POLICES = ['Calibri', 'Cambria', 'Arial', 'Times New Roman'];   // présentes partout (Office, LibreOffice : Carlito…)
const MISES = ['titre', 'section', 'points', 'chiffres', 'image', 'image_texte', 'comparaison', 'tableau', 'citation', 'etapes', 'questions', 'fin', 'libre'];

const hx = (c, d) => { const s = String(c ?? '').replace('#', ''); return /^[0-9a-f]{6}$/i.test(s) ? s.toUpperCase() : d; };
export function themeDe(t) {
  const nom = typeof t === 'string' ? t : t?.nom || t?.base;
  const base = THEMES[String(nom || 'marine').toLowerCase()] || THEMES.marine;
  const o = typeof t === 'object' && t ? t : {};
  const th = {}; for (const k of Object.keys(base)) th[k] = hx(o[k], base[k]);
  th.police_titre = POLICES.includes(o.police_titre) ? o.police_titre : 'Calibri';
  th.police = POLICES.includes(o.police) ? o.police : 'Calibri';
  return th;
}

// ---------- Mesure des textes (Calibri : ~0,47 em par caractère ; gras ~0,5) ----------
const largeurCar = (gras) => (gras ? 0.5 : 0.47);
function lignesDe(texte, taille, w, gras = false) {
  const parLigne = Math.max(4, Math.floor((w * 72 - 8) / (taille * largeurCar(gras))));
  let n = 0;
  for (const bout of String(texte).split('\n')) {
    const mots = bout.split(/\s+/).filter(Boolean); let l = 0, lignes = 1;
    for (const m of mots) { const k = m.length + (l ? 1 : 0); if (l + k > parLigne && l) { lignes++; l = m.length; } else l += k; }
    n += lignes;
  }
  return n;
}
const hauteurDe = (paras, w) => paras.reduce((s, p) => s + lignesDe(texteDe(p.runs), p.taille, w - (p.puce ? 0.35 : 0) - (p.niveau || 0) * 0.4, p.gras) * p.taille * (p.interligne || 1.18) / 72 + (p.apres ?? 8) / 72, 0);
const texteDe = runs => (runs || []).map(r => r.texte ?? '').join('');
// Donne aux paragraphes la plus grande taille (≤ max) qui tient dans la boîte ; jamais sous min. Rend { paras, tient }.
function ajuster(parasFn, w, h, max, min) {
  for (let t = max; t >= min; t -= 1) { const p = parasFn(t); if (hauteurDe(p, w) <= h) return { paras: p, taille: t, tient: true }; }
  return { paras: parasFn(min), taille: min, tient: false };
}

// ---------- Contraste (WCAG) ----------
const lum = c => { const v = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16) / 255).map(x => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
export const contraste = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

// ---------- Description → modèle disposé ----------
// desc : { theme, pied, numeros, diapos: [{ mise_en_page, titre, … , notes }] } ; lireImage(src) → { donnees, type, l, h } | null.
export function disposerDesign(desc, { lireImage = () => null, lireVideo = () => null } = {}) {
  if (!desc || typeof desc !== 'object' || !Array.isArray(desc.diapos) || !desc.diapos.length) throw new Error('présentation : « diapos » (liste) obligatoire');
  if (desc.diapos.length > 120) throw new Error('trop de diapos (120 au plus)');
  const th = themeDe(desc.theme);
  const pied = desc.pied != null ? String(desc.pied) : '';
  const numeros = desc.numeros !== false;
  const controles = [];
  const ctl = (n, niveau, quoi) => controles.push({ diapo: n, niveau, quoi });
  const total = desc.diapos.length;
  const diapos = desc.diapos.map((d0, i) => {
    const d = d0 && typeof d0 === 'object' ? d0 : { mise_en_page: 'points', titre: String(d0 ?? '') };
    const n = i + 1;
    let mise = String(d.mise_en_page || d.mise || d.type || '').toLowerCase().replace(/[ -]/g, '_');
    if (!MISES.includes(mise)) { if (mise) ctl(n, 'rouge', `mise_en_page « ${mise} » inconnue (${MISES.join(', ')}) : « points » utilisée`); mise = i === 0 ? 'titre' : 'points'; }
    const sombre = ['titre', 'section', 'questions', 'fin'].includes(mise) || (mise === 'citation' && d.sombre !== false);
    const fond = sombre ? th.sombre : th.fond;
    const cTexte = sombre ? th.sur_sombre : th.texte, cDiscret = sombre ? th.discret_sombre : th.discret;
    const el = [];
    const P = (texte, taille, o = {}) => ({ runs: colorer(runsDepuisMd(String(texte ?? '')), o.accent ?? (sombre ? th.accent2 : th.accent)), taille: Math.round(taille * K), couleur: o.couleur || cTexte, gras: !!o.gras, aligne: o.aligne || null, puce: o.puce || false, niveau: o.niveau || 0, apres: o.apres, interligne: o.interligne, police: o.police || th.police });
    const texte = (x, y, w, h, parasFn, { max, min, ancre = 'haut', fond: f = null, quoi = 'texte', arrondi = false, marge = 4 } = {}) => {
      const r = ajuster(parasFn, w - (marge * 2) / 72, h - (marge * 2) / 72, max, min);
      if (!r.tient) ctl(n, 'rouge', `${quoi} trop long : il déborde même en ${Math.round(min * K)} pt (raccourcis-le ou coupe la diapo en deux)`);
      el.push({ type: 'texte', x, y, w, h, ancre, fond: f, arrondi, marge, paragraphes: r.paras });
      return r;
    };
    const image = (src, x, y, w, h, { quoi = 'image', alt = '' } = {}) => {
      const im = src ? lireImage(String(src)) : null;
      if (!im) { ctl(n, 'rouge', `${quoi} introuvable ou illisible : ${src || '(aucune)'} (chemin relatif au fichier, PNG ou JPEG)`); el.push({ type: 'forme', forme: 'arrondi', x, y, w, h, couleur: th.doux, contour: th.discret }); el.push({ type: 'texte', x, y, w, h, ancre: 'milieu', paragraphes: [P(`[image manquante : ${src || '?'}]`, 14, { couleur: th.discret, aligne: 'centre' })] }); return null; }
      const r = Math.min(w / im.l, h / im.h); const iw = im.l * r, ih = im.h * r;
      const box = { x: x + (w - iw) / 2, y: y + (h - ih) / 2, w: iw, h: ih };
      const ppp = im.l / iw; if (ppp < 70) ctl(n, 'orange', `${quoi} ${src} agrandie au-delà de sa définition (${Math.round(ppp)} px/pouce : floue à l'écran) — fournis une image plus grande (≥ ${Math.ceil(iw * 110)} px de large) ou un SVG converti en PNG haute définition`);
      if (iw * ih < w * h * 0.35 && ['image'].includes(mise)) ctl(n, 'orange', `${quoi} ${src} n'occupe que ${Math.round((iw * ih) / (w * h) * 100)} % de la place prévue (forme très allongée) : recadre-la ou choisis « image_texte »`);
      el.push({ type: 'image', ...box, donnees: im.donnees, format: im.type, alt: alt || d.legende || '' });
      return box;
    };
    // Vidéo (01/12, oral d'anglais : « les vidéos du stage dans le PowerPoint ») : « video: img/accostage.mp4 » sur une diapo
    // « image » ou « image_texte » ; l'image de la diapo (image: ou apercu:) sert d'aperçu (ce qu'on voit avant de lancer).
    // Elle joue dans PowerPoint au clic ; LibreOffice et la planche de contrôle montrent l'aperçu.
    const video = (src, x, y, w, h) => {
      const v = lireVideo(String(src));
      if (!v || v.erreur) { ctl(n, 'rouge', `vidéo ${src} : ${v?.erreur || 'illisible'} (chemin relatif au fichier, MP4 de préférence)`); return image(d.apercu || d.image, x, y, w, h, { quoi: 'aperçu de la vidéo' }); }
      if (!['mp4', 'm4v', 'mov'].includes(v.ext)) ctl(n, 'orange', `vidéo ${src} en .${v.ext || '?'} : PowerPoint lit sûrement le MP4 (H.264) ; convertis-la avec video_monter (action convertir, format mp4)`);
      if (v.taille > 60 * 1024 * 1024) ctl(n, 'orange', `vidéo ${src} lourde (${Math.round(v.taille / 1048576)} Mo) : le .pptx sera gros à envoyer ; coupe-la ou compresse-la avec video_monter`);
      const src2 = d.apercu || d.image;
      const im = src2 ? lireImage(String(src2)) : null;
      if (!im) ctl(n, 'orange', `vidéo ${src} sans aperçu : ajoute « apercu: » (une image tirée de la vidéo : video_monter, action vignette), sinon on ne voit qu'un bouton lecture gris`);
      const ratio = im ? im.l / im.h : 16 / 9;
      const r = Math.min(w / ratio, h); const vw = r * ratio, vh = r;
      const box = { x: x + (w - vw) / 2, y: y + (h - vh) / 2, w: vw, h: vh };
      el.push({ type: 'video', ...box, donnees: v.donnees, ext: v.ext || 'mp4', apercu: im ? { donnees: im.donnees, format: im.type } : null, alt: d.legende || '' });
      return box;
    };
    const media = (x, y, w, h, o) => (d.video ? video(d.video, x, y, w, h) : image(d.image, x, y, w, h, o));
    // Titre des diapos de contenu, en haut à gauche ; « rubrique » = petite étiquette au-dessus (ex. « 02 · Simulation »).
    const enTete = () => {
      if (d.rubrique) el.push({ type: 'texte', x: M, y: 0.32, w: L - 2 * M, h: 0.34, ancre: 'bas', paragraphes: [P(String(d.rubrique).toUpperCase(), 12, { couleur: th.accent2, gras: true })] });
      if (d.titre) texte(M, d.rubrique ? 0.62 : 0.42, L - 2 * M, d.rubrique ? 0.88 : 1.0, t => [P(d.titre, t, { gras: true, couleur: th.accent, police: th.police_titre, accent: th.accent2 })], { max: 32, min: 24, ancre: 'milieu', quoi: 'titre' });
      else ctl(n, 'orange', 'diapo sans titre');
    };
    const puces = (liste, t, o = {}) => (Array.isArray(liste) ? liste : [liste]).filter(x => x != null && x !== '').flatMap(p => {
      if (typeof p === 'object' && !Array.isArray(p)) { const tete = P(p.texte ?? p.titre ?? '', t, { puce: o.puce ?? true, gras: !!p.titre && !p.texte, couleur: o.couleur, apres: 10 }); const sous = (p.sous || p.points || []).map(s => P(s, Math.max(t - 4, 14), { puce: true, niveau: 1, couleur: o.couleur || cDiscret, apres: 6 })); return [tete, ...sous]; }
      return [P(p, t, { puce: o.puce ?? true, couleur: o.couleur, apres: 12 })];
    });
    const zone = { x: M, y: HAUT, w: L - 2 * M, h: BAS - HAUT };
    const message = () => {
      if (!d.message) return zone.h;
      texte(M, BAS - 0.62, L - 2 * M, 0.62, t => [P(d.message, t, { gras: true, couleur: th.accent, accent: th.accent2 })], { max: 22, min: 16, ancre: 'milieu', quoi: 'message' });
      return zone.h - 0.75;
    };

    switch (mise) {
      case 'titre': {
        const aImg = !!d.image;
        const w = aImg ? 6.3 : L - 1.6;
        el.push({ type: 'forme', forme: 'rect', x: 0.8, y: 2.05, w: 0.9, h: 0.09, couleur: th.accent2 });
        texte(0.8, 2.3, w, 2.1, t => [P(d.titre || '', t, { gras: true, couleur: th.sur_sombre, police: th.police_titre })], { max: 44, min: 30, ancre: 'haut', quoi: 'titre' });
        if (d.sous_titre) texte(0.8, 4.45, w, 1.1, t => [P(d.sous_titre, t, { couleur: th.discret_sombre })], { max: 22, min: 16, quoi: 'sous-titre' });
        const bas = [d.auteur, d.date].filter(Boolean).join('   ·   ');
        if (bas) texte(0.8, 6.15, w, 0.6, t => [P(bas, t, { couleur: th.accent2, gras: true })], { max: 16, min: 12, ancre: 'milieu', quoi: 'auteur' });
        if (aImg) image(d.image, 7.55, 0.9, L - 7.55 - 0.6, H - 1.8, { quoi: 'image de titre' });
        break;
      }
      case 'section': {
        if (d.numero != null) el.push({ type: 'texte', x: 0.8, y: 1.6, w: 4, h: 1.5, ancre: 'bas', paragraphes: [P(String(d.numero).padStart(2, '0'), 72, { gras: true, couleur: th.accent2 })] });
        texte(0.8, 3.2, L - 1.6, 1.5, t => [P(d.titre || '', t, { gras: true, couleur: th.sur_sombre, police: th.police_titre })], { max: 44, min: 30, quoi: 'titre' });
        if (d.sous_titre) texte(0.8, 4.75, L - 1.6, 1.0, t => [P(d.sous_titre, t, { couleur: th.discret_sombre })], { max: 22, min: 16, quoi: 'sous-titre' });
        break;
      }
      case 'points':
      case 'image_texte': {
        enTete();
        const h = message();
        const aImg = !!(d.image || d.video);
        const gauche = (d.cote || 'droite') === 'gauche';
        const wt = aImg ? (d.texte_large ? 6.4 : 5.4) : zone.w;
        const xt = aImg && gauche ? L - M - wt : M;
        const liste = d.points ?? d.puces ?? [];
        const intro = d.texte ? [P(d.texte, 0, {})] : [];
        if (!liste.length && !d.texte && mise === 'points') ctl(n, 'orange', 'diapo « points » sans points ni texte');
        if (Array.isArray(liste) && liste.length > 6) ctl(n, 'orange', `${liste.length} points : 3 à 5 au plus, une idée par point (coupe la diapo ou passe des détails dans les notes)`);
        texte(xt, zone.y + 0.1, wt, h - 0.1, t => [...intro.map(p => ({ ...p, taille: t, apres: 14 })), ...puces(liste, t)], { max: aImg ? 24 : 26, min: 16, ancre: d.ancre === 'milieu' ? 'milieu' : 'haut', quoi: 'texte' });
        if (aImg) media(gauche ? M : M + wt + 0.4, zone.y, zone.w - wt - 0.4, h - (d.legende ? 0.45 : 0), { quoi: 'image' });
        if (aImg && d.legende) el.push({ type: 'texte', x: gauche ? M : M + wt + 0.4, y: zone.y + h - 0.42, w: zone.w - wt - 0.4, h: 0.4, ancre: 'milieu', paragraphes: [P(d.legende, 13, { couleur: th.discret, aligne: 'centre' })] });
        break;
      }
      case 'image': {
        enTete();
        const h = message() - (d.legende ? 0.45 : 0);
        media(zone.x, zone.y, zone.w, h, { quoi: 'image' });
        if (d.legende) el.push({ type: 'texte', x: M, y: zone.y + h + 0.02, w: zone.w, h: 0.4, ancre: 'milieu', paragraphes: [P(d.legende, 13, { couleur: th.discret, aligne: 'centre' })] });
        if (d.points?.length) ctl(n, 'orange', 'mise en page « image » : les points sont ignorés (prends « image_texte »)');
        break;
      }
      case 'chiffres': {
        enTete();
        const h0 = message();
        const ch = (d.chiffres || []).slice(0, 4);
        if (!ch.length) { ctl(n, 'rouge', 'diapo « chiffres » sans « chiffres: [{ valeur, legende }] »'); break; }
        if ((d.chiffres || []).length > 4) ctl(n, 'orange', 'plus de 4 chiffres : seuls les 4 premiers sont montrés');
        const hTexte = d.texte ? 1.1 : 0;
        const gap = 0.35, w = (zone.w - gap * (ch.length - 1)) / ch.length, hc = Math.min(3.4, h0 - hTexte - 0.2);
        const y = zone.y + 0.15 + (h0 - hTexte - 0.2 - hc) / 2;
        ch.forEach((c, k) => {
          const x = M + k * (w + gap);
          el.push({ type: 'forme', forme: 'arrondi', x, y, w, h: hc, couleur: th.doux });
          const v = typeof c === 'object' ? c : { valeur: c };
          const r = ajuster(t => [P(String(v.valeur ?? ''), t, { gras: true, couleur: k % 2 && d.alterner ? th.accent2 : th.accent, aligne: 'centre', police: th.police_titre })], w - 0.4, hc * 0.5, ch.length > 2 ? 54 : 66, 28);
          if (!r.tient) ctl(n, 'rouge', `chiffre « ${v.valeur} » trop long pour sa case`);
          el.push({ type: 'texte', x: x + 0.2, y: y + 0.25, w: w - 0.4, h: hc * 0.5, ancre: 'bas', paragraphes: r.paras });
          if (v.legende) texte(x + 0.25, y + 0.3 + hc * 0.5, w - 0.5, hc * 0.5 - 0.45, t => [P(v.legende, t, { couleur: th.texte, aligne: 'centre' })], { max: 18, min: 13, quoi: 'légende de chiffre' });
        });
        if (d.texte) texte(M, zone.y + h0 - hTexte, zone.w, hTexte, t => [P(d.texte, t, { aligne: 'centre' })], { max: 20, min: 15, ancre: 'milieu', quoi: 'texte' });
        break;
      }
      case 'comparaison': {
        enTete();
        const h = message();
        const gap = 0.4, w = (zone.w - gap) / 2;
        // Même taille de texte dans les deux colonnes : la plus grande qui tient dans CHACUNE.
        const parasCol = col => t => [...(col.texte ? [P(col.texte, t, { apres: 10 })] : []), ...puces(col.points || [], t)];
        const tailleCol = cote => { const col = d[cote] || {}; if (!(col.points?.length || col.texte)) return 22; let hr = h - 1.2; if (col.valeur) hr -= 1.3; if (col.image) hr -= (col.points?.length ? hr * 0.6 : hr) + 0.15; return ajuster(parasCol(col), w - 0.6 - 8 / 72, Math.max(hr, 0.6) - 8 / 72, 22, 14).taille; };
        const tc = Math.min(tailleCol('gauche'), tailleCol('droite'));
        [['gauche', th.accent2], ['droite', th.accent]].forEach(([cote, c], k) => {
          const col = d[cote] || {}; const x = M + k * (w + gap);
          el.push({ type: 'forme', forme: 'arrondi', x, y: zone.y, w, h, couleur: th.doux });
          texte(x + 0.3, zone.y + 0.2, w - 0.6, 0.7, t => [P(col.titre || (k ? 'Après' : 'Avant'), t, { gras: true, couleur: c })], { max: 24, min: 18, ancre: 'milieu', quoi: 'titre de colonne' });
          let y = zone.y + 1.0, hr = h - 1.2;
          if (col.valeur) { el.push({ type: 'texte', x: x + 0.3, y, w: w - 0.6, h: 1.2, ancre: 'milieu', paragraphes: [P(col.valeur, 54, { gras: true, couleur: c })] }); y += 1.3; hr -= 1.3; }
          if (col.image) { const hi = col.points?.length ? hr * 0.6 : hr; image(col.image, x + 0.3, y, w - 0.6, hi, { quoi: `image (${cote})` }); y += hi + 0.15; hr -= hi + 0.15; }
          if (col.points?.length || col.texte) texte(x + 0.3, y, w - 0.6, Math.max(hr, 0.6), parasCol(col), { max: tc, min: 14, quoi: `texte (${cote})` });
        });
        break;
      }
      case 'tableau': {
        enTete();
        const h = message();
        const lignes = Array.isArray(d.lignes) ? d.lignes : [];
        const entete = Array.isArray(d.colonnes) ? d.colonnes : null;
        const toutes = [...(entete ? [entete] : []), ...lignes].map(l => (Array.isArray(l) ? l : [l]).map(c => String(c ?? '')));
        if (!toutes.length) { ctl(n, 'rouge', 'tableau vide (« colonnes » et « lignes »)'); break; }
        const nc = Math.max(...toutes.map(l => l.length));
        if (nc > 6 || toutes.length > 9) ctl(n, 'orange', `tableau de ${toutes.length} lignes × ${nc} colonnes : trop dense pour une diapo (garde l'essentiel)`);
        const poids = Array.isArray(d.largeurs) && d.largeurs.length === nc ? d.largeurs.map(Number) : Array.from({ length: nc }, (_, j) => Math.max(6, ...toutes.map(l => Math.min((l[j] || '').length, 60))));
        const somme = poids.reduce((a, b) => a + b, 0); const largeurs = poids.map(p => (zone.w * p) / somme);
        let taille = 26;
        const hLigne = (l, t) => Math.max(...l.map((c, j) => lignesDe(c, t, largeurs[j] - 0.2))) * t * 1.2 / 72 + 0.22;
        for (; taille > 15; taille--) { if (toutes.reduce((s, l) => s + hLigne(l, taille), 0) <= h) break; }
        if (taille <= 15) ctl(n, 'rouge', 'tableau trop long pour la diapo, même en 15 pt');
        const hauteurs = toutes.map(l => hLigne(l, taille)); const reste = h - hauteurs.reduce((a, b) => a + b, 0);
        // Lignes du corps de même hauteur (la plus haute nécessaire), étirées pour occuper la place sans dépasser +0,5 pouce.
        const hCorps = Math.max(...hauteurs.slice(entete ? 1 : 0)), nCorps = toutes.length - (entete ? 1 : 0);
        const hUni = Math.min(Math.max(hCorps, ((h - (entete ? hauteurs[0] : 0)) / Math.max(nCorps, 1)) * 0.8), hCorps + 0.5);
        const hauteursFinales = toutes.map((l, i) => (entete && i === 0 ? hauteurs[0] + 0.05 : hUni)); void reste;
        const couleurs = d.couleurs_statut !== false;
        el.push({ type: 'tableau', x: M, y: zone.y, w: zone.w, h, largeurs, hauteurs: hauteursFinales, taille, entete: !!entete, couleurs: { entete: th.accent, sur_entete: 'FFFFFF', texte: th.texte, rayure: th.doux, fond: th.fond, trait: th.doux, accent: th.accent, accent2: th.accent2 },
          lignes: toutes.map((l, i) => Array.from({ length: nc }, (_, j) => { const runs = colorer(runsDepuisMd(l[j] || ''), th.accent); if (couleurs && !(entete && i === 0)) { const s = (l[j] || '').trim(); if (/^(fait|done|oui|yes|ok|✓)\b/i.test(s)) runs.forEach(r => { r.couleur = r.couleur || '15803D'; }); else if (/^(non|no|not|pas fait|à faire|to ?do|open|ouvert|en cours|partiel|partial|✗)\b/i.test(s)) runs.forEach(r => { r.couleur = r.couleur || 'B45309'; }); } return runs; })) });
        break;
      }
      case 'citation': {
        el.push({ type: 'texte', x: 0.9, y: 1.0, w: 2, h: 1.6, ancre: 'bas', paragraphes: [P('“', 120, { gras: true, couleur: th.accent2 })] });
        texte(1.3, 2.4, L - 2.6, 3.0, t => [P(d.texte || d.citation || '', t, { couleur: cTexte, police: th.police_titre })], { max: 36, min: 22, ancre: 'milieu', quoi: 'citation' });
        if (d.auteur) texte(1.3, 5.55, L - 2.6, 0.6, t => [P(`— ${d.auteur}`, t, { couleur: sombre ? th.discret_sombre : th.discret })], { max: 18, min: 14, quoi: 'auteur' });
        break;
      }
      case 'etapes': {
        enTete();
        const h = message();
        const et = (d.etapes || []).slice(0, 6);
        if (!et.length) { ctl(n, 'rouge', 'diapo « etapes » sans « etapes: [{ titre, texte }] »'); break; }
        if ((d.etapes || []).length > 6) ctl(n, 'orange', 'plus de 6 étapes : seules les 6 premières sont montrées');
        const gap = 0.3, w = (zone.w - gap * (et.length - 1)) / et.length, rond = 0.95, yR = zone.y + 0.35;
        el.push({ type: 'forme', forme: 'ligne', x: M + w / 2, y: yR + rond / 2, w: zone.w - w, h: 0, contour: th.discret, epaisseur: 1.5 });
        et.forEach((e0, k) => {
          const e = typeof e0 === 'object' ? e0 : { titre: String(e0) }; const x = M + k * (w + gap);
          el.push({ type: 'forme', forme: 'ellipse', x: x + w / 2 - rond / 2, y: yR, w: rond, h: rond, couleur: e.accent ? th.accent2 : th.accent });
          el.push({ type: 'texte', x: x + w / 2 - rond / 2, y: yR, w: rond, h: rond, ancre: 'milieu', marge: 0, paragraphes: [P(String(e.numero ?? k + 1), 20, { gras: true, couleur: 'FFFFFF', aligne: 'centre' })] });
          if (e.periode) el.push({ type: 'texte', x, y: yR + rond + 0.1, w, h: 0.5, ancre: 'milieu', paragraphes: [P(e.periode, 13, { couleur: th.accent2, gras: true, aligne: 'centre' })] });
          const y0 = yR + rond + (e.periode ? 0.65 : 0.2);
          texte(x, y0, w, zone.y + h - y0, t => [P(e.titre || '', t + 2, { gras: true, couleur: th.accent, aligne: 'centre', apres: 6 }), ...(e.texte ? [P(e.texte, t, { aligne: 'centre', couleur: th.texte })] : [])], { max: et.length > 4 ? 16 : 18, min: 12, quoi: `étape ${k + 1}` });
        });
        break;
      }
      case 'questions':
      case 'fin': {
        texte(0.8, 0.9, L - 1.6, 1.3, t => [P(d.titre || (mise === 'fin' ? 'Merci' : 'Questions'), t, { gras: true, couleur: th.sur_sombre, police: th.police_titre })], { max: 44, min: 30, ancre: 'bas', quoi: 'titre' });
        el.push({ type: 'forme', forme: 'rect', x: 0.8, y: 2.35, w: 0.9, h: 0.09, couleur: th.accent2 });
        const liste = d.points ?? d.questions ?? [];
        if (liste.length || d.texte) texte(0.8, 2.75, L - 1.6, 3.9, t => [...(d.texte ? [P(d.texte, t, { couleur: th.discret_sombre, apres: 14 })] : []), ...puces(liste, t, { puce: mise === 'questions' ? 'num' : true, couleur: th.sur_sombre })], { max: 26, min: 16, quoi: 'texte' });
        break;
      }
      case 'libre': {
        if (d.titre) enTete();
        for (const [k, e] of (d.elements || []).slice(0, 40).entries()) {
          const x = Number(e.x), y = Number(e.y), w = Number(e.w), h = Number(e.h);
          if (![x, y, w, h].every(Number.isFinite)) { ctl(n, 'rouge', `élément ${k + 1} : x, y, w, h (pouces, diapo 13,33 × 7,5) obligatoires`); continue; }
          if (x < 0 || y < 0 || x + w > L + 0.01 || y + h > H + 0.01) ctl(n, 'rouge', `élément ${k + 1} sort de la diapo (13,33 × 7,5 pouces)`);
          if (e.type === 'image') image(e.image || e.src, x, y, w, h, { quoi: `image ${k + 1}` });
          else if (e.type === 'forme') el.push({ type: 'forme', forme: ['rect', 'arrondi', 'ellipse', 'ligne'].includes(e.forme) ? e.forme : 'rect', x, y, w, h, couleur: e.couleur ? hx(e.couleur, th.doux) : (e.forme === 'ligne' ? null : th.doux), contour: e.contour ? hx(e.contour, th.discret) : (e.forme === 'ligne' ? th.discret : null), epaisseur: Number(e.epaisseur) || 1.5 });
          else texte(x, y, w, h, t => (Array.isArray(e.points) ? puces(e.points, t) : [P(e.texte ?? '', t, { gras: !!e.gras, aligne: e.aligne, couleur: e.couleur ? hx(e.couleur, cTexte) : undefined })]), { max: Number(e.taille) || 20, min: Math.min(12, Number(e.taille) || 20), ancre: e.ancre || 'haut', fond: e.fond ? hx(e.fond, null) : null, arrondi: !!e.arrondi, quoi: `texte ${k + 1}` });
        }
        break;
      }
    }
    // Pied : sur les diapos de contenu seulement.
    if (!sombre && mise !== 'citation') {
      if (pied) el.push({ type: 'texte', x: M, y: H - 0.5, w: 8, h: 0.32, ancre: 'milieu', paragraphes: [P(pied, 10, { couleur: th.discret })] });
      if (numeros) el.push({ type: 'texte', x: L - M - 1.5, y: H - 0.5, w: 1.5, h: 0.32, ancre: 'milieu', paragraphes: [P(`${n} / ${total}`, 10, { couleur: th.discret, aligne: 'droite' })] });
    }
    // Contrôles de fond : trop de mots, contraste.
    const mots = el.filter(e => e.type === 'texte').flatMap(e => e.paragraphes).map(p => texteDe(p.runs)).join(' ').split(/\s+/).filter(Boolean).length;
    if (mots > 70 && !['libre', 'tableau'].includes(mise)) ctl(n, 'orange', `${mots} mots à l'écran : une diapo se lit en 5 secondes, garde 40 mots au plus et mets le reste dans les notes`);
    if (contraste(cTexte, fond) < 4.5) ctl(n, 'rouge', `contraste trop faible entre le texte (${cTexte}) et le fond (${fond})`);
    if (!String(d.notes || '').trim() && !['titre', 'section'].includes(mise)) ctl(n, 'info', 'pas de notes de l\'orateur');
    return { fond, elements: el, notes: String(d.notes || '').trim(), mise };
  });
  // Durée de l'oral : les notes se disent à ~130 mots par minute.
  const motsOral = diapos.reduce((s, x) => s + (x.notes ? x.notes.split(/\s+/).filter(Boolean).length : 0), 0);
  const duree = Number(desc.duree_minutes);
  if (duree > 0 && motsOral) { const min = motsOral / 130; if (min > duree * 1.03) ctl(0, 'rouge', `oral trop long : ${motsOral} mots de notes ≈ ${min.toFixed(1)} min pour ${duree} min demandées (vise ≤ ${Math.round(duree * 130)} mots ; coupe d'abord ce qui n'est pas le cœur du sujet)`); else if (min < duree * 0.75) ctl(0, 'orange', `oral court : ≈ ${min.toFixed(1)} min de notes pour ${duree} min`); }
  else if (!duree && diapos.length > 4) ctl(0, 'info', 'durée de l\'oral non donnée (« duree_minutes ») : la longueur des notes n\'est pas contrôlée');
  // Monotonie : la même mise en page 4 fois de suite.
  for (let i = 3; i < diapos.length; i++) if (['points'].includes(diapos[i].mise) && diapos.slice(i - 3, i + 1).every(x => x.mise === diapos[i].mise)) { ctl(i + 1, 'orange', '4 diapos « points » d\'affilée : varie (chiffres, image, comparaison, etapes…)'); break; }
  if (!diapos.some(x => x.elements.some(e => e.type === 'image' || e.type === 'video')) && diapos.length > 5) ctl(0, 'orange', 'aucune image ni schéma dans toute la présentation : ajoute les figures du sujet');
  const oral = { mots: motsOral, minutes: Math.round((motsOral / 130) * 10) / 10, ...(duree > 0 ? { demande: duree } : {}) };
  controles.oral = oral;   // propriété du tableau : suit les contrôles jusqu'à la réponse de convertir_document
  return { largeur: L, hauteur: H, theme: th, diapos: diapos.map(({ mise, ...x }) => x), controles, oral };
}
// Le gras d'un texte prend la couleur d'accent (mise en valeur), sauf couleur déjà donnée.
function colorer(runs, accent) { return runs.map(r => (r.gras && !r.couleur && accent ? { ...r, couleur: accent } : r)); }

// ---------- .diapos.md → description (même moteur, mises en page devinées) ----------
// En-tête YAML (title/titre, subtitle/sous_titre, author/auteur, date, theme, pied) → diapo de titre. Chaque bloc « --- » :
// « # Titre » ; « ## sous-titre » seul → section ; image seule → image ; image + texte → image_texte ; tableau Markdown →
// tableau ; sinon points. Notes : « Notes : … » ou bloc « ::: notes … ::: » (syntaxe Pandoc).
export function descriptionDepuisMd(md) {
  let t = String(md ?? '').replace(/\r\n?/g, '\n');
  const meta = {};
  const fm = t.match(/^---\n([\s\S]*?)\n---\n/);
  if (fm && /^\w+\s*:/m.test(fm[1])) { for (const l of fm[1].split('\n')) { const m = l.match(/^(\w+)\s*:\s*(.*)$/); if (m) meta[m[1].toLowerCase()] = m[2].trim().replace(/^["']|["']$/g, ''); } t = t.slice(fm[0].length); }
  const diapos = [];
  if (meta.title || meta.titre) diapos.push({ mise_en_page: 'titre', titre: meta.title || meta.titre, sous_titre: meta.subtitle || meta.sous_titre || '', auteur: meta.author || meta.auteur || '', date: meta.date || '' });
  const blocs = t.split(/\n-{3,}\s*\n/).map(b => b.trim()).filter(Boolean);
  for (const b0 of blocs) {
    let notes = '';
    let b = b0.replace(/^:::\s*notes\s*\n([\s\S]*?)\n:::\s*$/gim, (m, n) => { notes += (notes ? '\n' : '') + n.trim(); return ''; });
    const lignes = [];
    let enNotes = false;
    for (const l of b.split('\n')) { const m = l.match(/^\s*(notes?|note de l'orateur)\s*:\s*(.*)$/i); if (enNotes) { notes += '\n' + l; continue; } if (m) { enNotes = true; notes += (notes ? '\n' : '') + m[2]; continue; } lignes.push(l); }
    const d = { notes: notes.trim() };
    const corps = [], images = [], table = [];
    for (const l of lignes) {
      let m;
      if (!d.titre && (m = l.match(/^#\s+(.*)$/))) { d.titre = m[1].trim(); continue; }
      if (!d.sous_titre && !corps.length && (m = l.match(/^##\s+(.*)$/))) { d.sous_titre = m[1].trim(); continue; }
      if ((m = l.match(/^\s*!\[([^\]]*)\]\(([^)\s]+)[^)]*\)\s*$/))) { images.push({ src: m[2], alt: m[1] }); continue; }
      if (/^\s*\|.*\|\s*$/.test(l)) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(l)) table.push(l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())); continue; }
      if ((m = l.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) { corps.push({ puce: true, niveau: m[1].length >= 2 ? 1 : 0, texte: m[3] }); continue; }
      if (l.trim()) corps.push({ puce: false, texte: l.trim().replace(/^#{2,6}\s+/, '') });
    }
    const points = []; for (const c of corps) { if (c.niveau && points.length && typeof points.at(-1) === 'object') points.at(-1).sous.push(c.texte); else points.push({ texte: c.texte, sous: [] }); }
    const simples = points.map(p => (p.sous.length ? p : p.texte));
    if (table.length) Object.assign(d, { mise_en_page: 'tableau', colonnes: table[0], lignes: table.slice(1) });
    else if (images.length && !corps.length) Object.assign(d, { mise_en_page: 'image', image: images[0].src, legende: images[0].alt || undefined });
    else if (images.length) Object.assign(d, { mise_en_page: 'image_texte', image: images[0].src, points: simples });
    else if (!corps.length && d.sous_titre) Object.assign(d, { mise_en_page: 'section' });
    else if (/^(quiz|questions?)\b/i.test(d.titre || '')) Object.assign(d, { mise_en_page: 'questions', points: simples });
    else Object.assign(d, { mise_en_page: 'points', points: simples });
    diapos.push(d);
  }
  return { theme: meta.theme || 'marine', pied: meta.pied || meta.footer || [meta.author || meta.auteur].filter(Boolean).join(''), diapos };
}

// Résumé lisible des contrôles (réponse de l'outil).
export function resumeControles(c) {
  const r = c.filter(x => x.niveau === 'rouge'), o = c.filter(x => x.niveau === 'orange');
  return { a_corriger: r.length, a_ameliorer: o.length, ...(c.oral ? { oral: c.oral } : {}), liste: c.filter(x => x.niveau !== 'info').slice(0, 40).map(x => `${x.diapo ? `diapo ${x.diapo}` : 'présentation'} [${x.niveau}] ${x.quoi}`), sans_notes: c.filter(x => x.niveau === 'info').map(x => x.diapo) };
}
