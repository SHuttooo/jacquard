// Rendu HTML des fichiers bureautiques (classeur, document, présentation, PDF), partagé par l'aperçu de l'interface
// (web/bureautique.js) et l'export PDF du serveur (server/bureautique.mjs, Chromium sans script ni réseau).
// SÛR PAR CONSTRUCTION : tout texte venu du fichier est échappé ; les couleurs ne passent que si elles sont des codes
// hexadécimaux ; les images ne sont que des data: URI d'images matricielles vérifiées ; aucun lien n'est cliquable vers
// l'extérieur depuis l'aperçu (le texte du lien est montré). Aucun script, aucune ressource externe.

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hex = c => (/^[0-9A-Fa-f]{6}$/.test(String(c || '')) ? `#${c}` : null);
const nb = (x, d = 0) => (Number.isFinite(Number(x)) ? Number(Number(x).toFixed(d)) : 0);
const imageSure = s => (/^data:image\/(png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/=]+$/.test(String(s || '')) ? s : null);
const colL = n => { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

// ---------- Classeur ----------
// feuille : { nom, lignes: [[{ t, f, k, s }]], colonnes: [largeur…], figer: { l, c }, fusions: ['A1:C1'], masquee }
// s (style) : { g, i, u, c (couleur), b (fond), a (aligne), r (retour), t (taille), bh, bb, bg, bd (bordures) }.
const styleCellule = s => {
  if (!s) return '';
  const o = [];
  if (s.g) o.push('font-weight:700'); if (s.i) o.push('font-style:italic'); if (s.u) o.push('text-decoration:underline');
  if (hex(s.c)) o.push(`color:${hex(s.c)}`); if (hex(s.b)) o.push(`background:${hex(s.b)}`);
  if (['left', 'center', 'right'].includes(s.a)) o.push(`text-align:${s.a}`);
  if (s.r) o.push('white-space:pre-wrap');
  if (s.t && s.t !== 11) o.push(`font-size:${nb(Math.min(Math.max(s.t, 6), 40) / 11, 2)}em`);
  const B = { fin: '1px solid #7f7f7f', moyen: '2px solid #404040', epais: '3px solid #202020' };
  for (const [k, css] of [['bh', 'top'], ['bb', 'bottom'], ['bg', 'left'], ['bd', 'right']]) if (B[s[k]]) o.push(`border-${css}:${B[s[k]]}`);
  return o.length ? ` style="${o.join(';')}"` : '';
};
export function rendreFeuille(f, { formules = false, numeros = true, maxLignes = 3000 } = {}) {
  const lignes = (f.lignes || []).slice(0, maxLignes);
  const nc = Math.max(1, ...lignes.map(l => l.length));
  const cachees = new Set(), spans = new Map();
  for (const fu of f.fusions || []) {
    const m = String(fu).match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/); if (!m) continue;
    const ci = s => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
    const c1 = ci(m[1]), l1 = +m[2], c2 = ci(m[3]), l2 = +m[4];
    spans.set(`${l1},${c1}`, { cs: c2 - c1 + 1, rs: l2 - l1 + 1 });
    for (let l = l1; l <= l2; l++) for (let c = c1; c <= c2; c++) if (l !== l1 || c !== c1) cachees.add(`${l},${c}`);
  }
  const fl = f.figer?.l || 0, fc = f.figer?.c || 0;
  const largeurs = Array.from({ length: nc }, (_, j) => { const w = f.colonnes?.[j]; return w === 0 ? 0 : Math.round(Math.min(Math.max((w || 10) * 7.2 + 10, 28), 700)); });
  let gauche = numeros ? 42 : 0; const pos = largeurs.map(w => { const p = gauche; gauche += w; return p; });
  let h = `<table class="bt-grille"><colgroup>${numeros ? '<col style="width:42px">' : ''}${largeurs.map(w => `<col style="width:${w}px">`).join('')}</colgroup>`;
  if (numeros) h += `<thead><tr><th class="bt-coin"></th>${largeurs.map((w, j) => `<th class="bt-col${j < fc ? ' bt-fc' : ''}"${j < fc ? ` style="left:${pos[j]}px"` : ''}>${colL(j + 1)}</th>`).join('')}</tr></thead>`;
  h += '<tbody>';
  lignes.forEach((l, i) => {
    const fig = i < fl;
    h += `<tr${fig ? ' class="bt-fl"' : ''}${fig ? ` style="--bt-top:${numeros ? 24 + i * 24 : i * 24}px"` : ''}>${numeros ? `<th class="bt-num">${i + 1}</th>` : ''}`;
    for (let j = 0; j < nc; j++) {
      if (cachees.has(`${i + 1},${j + 1}`)) continue;
      const c = l[j] || null, sp = spans.get(`${i + 1},${j + 1}`);
      const cls = [c?.k === 'n' ? 'bt-n' : '', c?.e ? 'bt-err' : '', c?.f ? 'bt-fx' : '', j < fc ? 'bt-fc' : ''].filter(Boolean).join(' ');
      const texte = formules && c?.f ? `=${c.f}` : (c?.t ?? '');
      let st = styleCellule(c?.s);
      if (j < fc) st = st ? st.replace(/"$/, `;left:${pos[j]}px"`) : ` style="left:${pos[j]}px"`;
      h += `<td${cls ? ` class="${cls}"` : ''}${st}${sp ? `${sp.cs > 1 ? ` colspan="${sp.cs}"` : ''}${sp.rs > 1 ? ` rowspan="${sp.rs}"` : ''}` : ''}${c?.f ? ` title="${esc('=' + c.f)}"` : ''}>${esc(texte)}</td>`;
    }
    h += '</tr>';
  });
  h += '</tbody></table>';
  if ((f.lignes || []).length > maxLignes) h += `<p class="bt-note">${f.lignes.length - maxLignes} lignes de plus non affichées.</p>`;
  return h;
}
export function rendreClasseur(m, { id = 'bt', formules = false, pourPdf = false } = {}) {
  const fs = (m.feuilles || []).filter(f => !f.masquee || pourPdf);
  if (pourPdf) return fs.map(f => `<section class="bt-page-feuille"><h2 class="bt-titre-feuille">${esc(f.nom)}</h2>${rendreFeuille(f, { numeros: false, maxLignes: 20000 })}</section>`).join('');
  const onglets = fs.map((f, i) => `<button type="button" class="bt-onglet${i === 0 ? ' on' : ''}" data-bt-onglet="${i}" data-bt-cible="${esc(id)}">${esc(f.nom)}</button>`).join('');
  const nbF = fs.reduce((n, f) => n + f.lignes.flat().filter(c => c?.f).length, 0);
  return `<div class="bt-classeur" id="${esc(id)}">
<div class="bt-feuilles">${fs.map((f, i) => `<div class="bt-feuille" data-bt-feuille="${i}"${i ? ' hidden' : ''}>${f.lignes.length ? rendreFeuille(f, { formules }) : '<p class="bt-note">Feuille vide.</p>'}</div>`).join('')}</div>
<div class="bt-onglets">${onglets}${nbF ? `<span class="bt-esp"></span><label class="bt-bascule"><input type="checkbox" data-bt-formules="${esc(id)}"${formules ? ' checked' : ''}> Formules (${nbF})</label>` : ''}</div></div>`;
}

// ---------- Document ----------
const runsHtml = (runs, base = 11) => (runs || []).map(r => {
  let t = esc(r.texte ?? '').replace(/\n/g, '<br>').replace(/\t/g, '&emsp;');
  if (r.code) t = `<code>${t}</code>`; if (r.gras) t = `<strong>${t}</strong>`; if (r.italique) t = `<em>${t}</em>`;
  if (r.souligne) t = `<u>${t}</u>`; if (r.barre) t = `<s>${t}</s>`;
  const st = [hex(r.couleur) ? `color:${hex(r.couleur)}` : '', r.taille && r.taille !== base ? `font-size:${nb(Math.min(Math.max(r.taille, 6), 96) / base, 2)}em` : ''].filter(Boolean).join(';');
  if (st) t = `<span style="${st}">${t}</span>`;
  if (r.lien) t = `<span class="bt-lien" title="${esc(r.lien)}">${t}</span>`;
  return t;
}).join('');
export function rendreDocument(blocs) {
  let h = '<div class="bt-page">';
  for (const b of blocs || []) {
    switch (b.t) {
      case 'titre': { const n = Math.min(Math.max(Number(b.niveau) || 1, 1), 6); h += `<h${n}>${runsHtml(b.runs)}</h${n}>`; break; }
      case 'para': h += `<p${{ centre: ' style="text-align:center"', droite: ' style="text-align:right"', justifie: ' style="text-align:justify"' }[b.aligne] || ''}>${runsHtml(b.runs) || '&nbsp;'}</p>`; break;
      case 'citation': h += `<blockquote>${runsHtml(b.runs)}</blockquote>`; break;
      case 'code': h += `<pre><code>${esc(b.texte)}</code></pre>`; break;
      case 'liste': {
        const tag = b.ordonnee ? 'ol' : 'ul'; let niv = -1;
        for (const x of b.items) { const n = Math.min(Number(x.niveau) || 0, 6); while (niv < n) { h += `<${tag}>`; niv++; } while (niv > n) { h += `</${tag}>`; niv--; } h += `<li>${runsHtml(x.runs)}</li>`; }
        while (niv >= 0) { h += `</${tag}>`; niv--; }
        break;
      }
      case 'tableau': h += `<table class="bt-tab">${(b.lignes || []).map((l, i) => `<tr>${l.map(c => (i === 0 && b.entete ? `<th>${runsHtml(c)}</th>` : `<td>${runsHtml(c)}</td>`)).join('')}</tr>`).join('')}</table>`; break;
      case 'image': { const src = imageSure(b.src); h += src ? `<figure><img src="${src}" alt="${esc(b.alt || '')}"${b.l ? ` style="max-width:min(100%,${nb(b.l)}px)"` : ''}>${b.alt ? `<figcaption>${esc(b.alt)}</figcaption>` : ''}</figure>` : `<p class="bt-note">[image${b.alt ? ` : ${esc(b.alt)}` : ''}]</p>`; break; }
      case 'saut': h += '<hr class="bt-saut">'; break;
      case 'regle': h += '<hr>'; break;
    }
  }
  return h + '</div>';
}

// ---------- Présentation ----------
export function rendreDiapo(d, L, H, { numero = null } = {}) {
  const pc = (v, t) => nb((Number(v) / t) * 100, 3);
  let h = `<div class="bt-diapo" style="aspect-ratio:${nb(L, 3)}/${nb(H, 3)};background:${hex(d.fond) || '#fff'};--bt-l:${nb(L, 3)}">`;
  for (const e of d.elements || []) {
    const box = `left:${pc(e.x, L)}%;top:${pc(e.y, H)}%;width:${pc(e.w, L)}%;height:${pc(e.h, H)}%`;
    if (e.type === 'barre') h += `<div class="bt-el" style="${box};background:${hex(e.couleur) || '#ccc'}"></div>`;
    // Formes et tableaux des présentations mises en page (server/bureautique-diapos.mjs).
    else if (e.type === 'forme') {
      if (e.forme === 'ligne') h += `<div class="bt-el" style="left:${pc(e.x, L)}%;top:${pc(e.y, H)}%;width:${pc(e.w, L)}%;height:0;border-top:${nb(Math.min(Math.max(Number(e.epaisseur) || 1.5, 0.5), 6), 1)}px solid ${hex(e.contour) || '#999'}"></div>`;
      else h += `<div class="bt-el" style="${box};background:${hex(e.couleur) || 'transparent'}${hex(e.contour) ? `;border:1px solid ${hex(e.contour)}` : ''};border-radius:${e.forme === 'ellipse' ? '50%' : e.forme === 'arrondi' ? '1.2cqw' : '0'}"></div>`;
    }
    else if (e.type === 'tableau') {
      const c = e.couleurs || {}, taille = `font-size:calc(${nb(Math.min(Math.max(Number(e.taille) || 16, 6), 60), 1)} / ${nb(L, 3)} / 72 * 100cqw)`;
      const somme = (e.largeurs || []).reduce((a, b) => a + Number(b || 0), 0) || 1;
      h += `<table class="bt-el bt-dtab" style="left:${pc(e.x, L)}%;top:${pc(e.y, H)}%;width:${pc(e.w, L)}%;${taille}"><colgroup>${(e.largeurs || []).map(w => `<col style="width:${nb((Number(w) / somme) * 100, 2)}%">`).join('')}</colgroup>${(e.lignes || []).map((l, i) => { const ent = e.entete && i === 0; const fond = ent ? hex(c.entete) || '#1F3A5F' : (i % 2 === (e.entete ? 0 : 1) ? hex(c.rayure) || '#F2F2F2' : hex(c.fond) || '#FFFFFF'); return `<tr>${l.map(runs => `<td style="background:${fond};color:${ent ? hex(c.sur_entete) || '#FFFFFF' : hex(c.texte) || '#262626'}${ent ? ';font-weight:700' : ''}${e.hauteurs?.[i] ? `;height:calc(${nb(e.hauteurs[i], 3)} / ${nb(L, 3)} * 100cqw)` : ''}">${runsHtml(runs, e.taille || 16)}</td>`).join('')}</tr>`; }).join('')}</table>`;
    }
    else if (e.type === 'image') { const src = imageSure(e.src); if (src) h += `<img class="bt-el" style="${box};object-fit:contain" src="${src}" alt="${esc(e.alt || '')}">`; }
    else if (e.type === 'texte') {
      const ancre = { milieu: 'center', bas: 'flex-end' }[e.ancre] || 'flex-start';
      h += `<div class="bt-el bt-zone" style="${box};justify-content:${ancre}${hex(e.fond) ? `;background:${hex(e.fond)}` : ''}${e.arrondi ? ';border-radius:1.2cqw' : ''}">`;
      let liste = null;
      for (const p of e.paragraphes || []) {
        const taille = `font-size:calc(${nb(Math.min(Math.max(p.taille || 18, 6), 96), 1)} / ${nb(L, 3)} / 72 * 100cqw)`;
        const st = `${taille}${hex(p.couleur) ? `;color:${hex(p.couleur)}` : ''}${p.gras ? ';font-weight:700' : ''}${{ centre: ';text-align:center', droite: ';text-align:right' }[p.aligne] || ''}${p.niveau ? `;margin-left:${nb(p.niveau * 1.4, 1)}em` : ''}`;
        const contenu = runsHtml(p.runs, p.taille || 18) || '&nbsp;';
        if (p.puce) { const tag = p.puce === 'num' ? 'ol' : 'ul'; if (liste !== tag) { if (liste) h += `</${liste}>`; h += `<${tag}>`; liste = tag; } h += `<li style="${st}">${contenu}</li>`; }
        else { if (liste) { h += `</${liste}>`; liste = null; } h += `<p style="${st}">${contenu}</p>`; }
      }
      if (liste) h += `</${liste}>`;
      h += '</div>';
    }
  }
  if (numero != null) h += `<span class="bt-dnum">${numero}</span>`;
  return h + '</div>';
}
export function rendrePresentation(m, { notes = true } = {}) {
  const L = m.largeur || 13.333, H = m.hauteur || 7.5;
  return `<div class="bt-diapos">${(m.diapos || []).map((d, i) => `<div class="bt-diapo-cadre">${rendreDiapo(d, L, H, { numero: i + 1 })}${notes && d.notes ? `<details class="bt-notes"><summary>Notes</summary><p>${esc(d.notes).replace(/\n/g, '<br>')}</p></details>` : ''}</div>`).join('')}</div>`;
}

// ---------- PDF (pages rendues en images par le serveur) ----------
export function rendrePdf(m, url) {
  const u = String(url || '');
  if (!/^\/api\/(projects\/[\w-]+|base)\/brut\?/.test(u)) return '<p class="bt-note">PDF : adresse inattendue.</p>';
  const n = Math.min(Number(m.pages) || 0, 500);
  return `<div class="bt-pdf">${Array.from({ length: n }, (_, i) => `<img class="bt-pdf-page" loading="lazy" src="${esc(u)}&amp;pdfpage=${i + 1}" alt="page ${i + 1}">`).join('')}${m.pages > 500 ? '<p class="bt-note">Seules les 500 premières pages sont montrées.</p>' : ''}</div>`;
}

export const CSS = `
.bt-classeur{display:flex;flex-direction:column;border:1px solid var(--border,#d0d0d0);border-radius:8px;overflow:hidden;background:#fff;color:#1f1f1f;max-height:78vh}
.bt-feuilles{overflow:auto;flex:1;min-height:120px}
.bt-grille{border-collapse:separate;border-spacing:0;table-layout:fixed;font:13px/1.35 Calibri,Carlito,"Segoe UI",Arial,sans-serif;color:#1f1f1f}
.bt-grille td,.bt-grille th{border-right:1px solid #e3e3e3;border-bottom:1px solid #e3e3e3;padding:2px 5px;height:20px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;background:#fff;vertical-align:bottom}
.bt-grille thead th{position:sticky;top:0;z-index:3;background:#f3f3f3;color:#555;font-weight:400;text-align:center;height:22px}
.bt-grille .bt-num{position:sticky;left:0;z-index:2;background:#f3f3f3;color:#555;font-weight:400;text-align:center}
.bt-grille .bt-coin{position:sticky;left:0;z-index:4}
.bt-grille tr.bt-fl td,.bt-grille tr.bt-fl th.bt-num{position:sticky;top:var(--bt-top);z-index:2}
.bt-grille tr.bt-fl td{box-shadow:inset 0 -1px 0 #b0b0b0}
.bt-grille td.bt-fc,.bt-grille th.bt-fc{position:sticky;z-index:2}
.bt-grille tr.bt-fl td.bt-fc{z-index:3}
.bt-grille td.bt-n{text-align:right}
.bt-grille td.bt-err{color:#c00}
.bt-grille td.bt-fx{cursor:help}
.bt-onglets{display:flex;gap:2px;align-items:center;padding:4px 6px;background:#f3f3f3;border-top:1px solid #d0d0d0;overflow-x:auto;flex-shrink:0}
.bt-onglet{border:1px solid transparent;background:none;padding:4px 12px;border-radius:0 0 6px 6px;font:13px Calibri,Carlito,"Segoe UI",sans-serif;color:#333;cursor:pointer;white-space:nowrap}
.bt-onglet.on{background:#fff;border-color:#c8c8c8;border-top-color:#fff;color:#185c37;font-weight:700;box-shadow:0 2px 0 #185c37 inset}
.bt-esp{flex:1}.bt-bascule{font-size:12px;color:#555;white-space:nowrap;display:flex;gap:4px;align-items:center}
.bt-page{background:#fff;color:#1f1f1f;max-width:820px;margin:0 auto;padding:56px 64px;box-shadow:0 1px 4px rgba(0,0,0,.18);border-radius:2px;font:15px/1.55 Calibri,Carlito,"Segoe UI",Arial,sans-serif}
.bt-page h1{font-size:1.9em;color:#1f3864;margin:.6em 0 .3em}.bt-page h2{font-size:1.45em;color:#2f5496;margin:.8em 0 .3em}.bt-page h3{font-size:1.2em;color:#1f3864}.bt-page h4,.bt-page h5,.bt-page h6{font-size:1.05em;color:#2f5496}
.bt-page p{margin:.35em 0}.bt-page blockquote{border-left:3px solid #aaa;margin:.6em 0;padding:.2em .9em;color:#555;font-style:italic}
.bt-page pre{background:#f4f4f4;padding:8px 10px;border-radius:4px;overflow:auto;font-size:.85em}.bt-page code{font-family:Consolas,monospace;background:#f4f4f4;padding:0 3px;border-radius:3px}
.bt-tab{border-collapse:collapse;width:100%;margin:.6em 0}.bt-tab td,.bt-tab th{border:1px solid #bfbfbf;padding:4px 7px;text-align:left;vertical-align:top}.bt-tab th{background:#e8eef7}
.bt-page figure{margin:.8em 0;text-align:center}.bt-page figure img{max-width:100%;height:auto}.bt-page figcaption{font-size:.85em;color:#666}
.bt-saut{border:0;border-top:1px dashed #bbb;margin:2em -64px}
.bt-lien{color:#0563c1;text-decoration:underline}
.bt-diapos{display:flex;flex-direction:column;gap:18px;align-items:stretch}
.bt-diapo-cadre{max-width:960px;width:100%;margin:0 auto}
.bt-diapo{position:relative;width:100%;container-type:inline-size;border:1px solid #d0d0d0;box-shadow:0 1px 4px rgba(0,0,0,.15);overflow:hidden;color:#262626;font-family:Calibri,Carlito,"Segoe UI",Arial,sans-serif;--bt-h:100cqh}
.bt-el{position:absolute;box-sizing:border-box}
.bt-zone{display:flex;flex-direction:column;padding:.25cqw .5cqw;overflow:hidden;line-height:1.15}
.bt-zone p{margin:0 0 .35em}.bt-zone ul,.bt-zone ol{margin:0 0 .2em;padding-left:1.3em}.bt-zone li{margin:0 0 .35em}
.bt-dtab{border-collapse:collapse;table-layout:fixed;line-height:1.15}.bt-dtab td{padding:.35cqw .6cqw;border:1px solid #ddd;vertical-align:middle;overflow:hidden}
.bt-dnum{position:absolute;right:1.2%;bottom:1.5%;font-size:1.25cqw;color:#999}
.bt-notes{font-size:13px;color:#555;margin-top:4px}
.bt-pdf{display:flex;flex-direction:column;gap:12px;align-items:center}.bt-pdf-page{max-width:100%;width:820px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.2);min-height:200px}
.bt-note{color:#777;font-size:13px}
.bt-barre{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 10px}
.bt-barre .bt-msg{font-size:12px;color:var(--muted,#666)}
.bt-code{max-height:70vh;overflow:auto}
.bt-page-feuille{page-break-after:always}.bt-titre-feuille{font:700 16px Calibri,Carlito,sans-serif;margin:0 0 8px}
`;
