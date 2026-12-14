// Thèmes et détails techniques de Jacquard (30/11, demandes de l’utilisateur : « rendre l'application plus light », puis
// « 50 nuances de bleu et de noir » : de la couleur, une galerie de thèmes variés et son propre thème).
// - Galerie (Réglages › Apparence) : 20 thèmes rangés en Clairs / Sombres / Caractère, plus « Mes thèmes ».
//   · 12 écrits à la main en CSS (web/style.css pour Basalte… Cuivre, web/themes.css pour Sombre, Clair, Gris, Nuit,
//     Sauge, Sable) : posés par l'attribut data-palette.
//   · 8 dérivés (web/teintes.js : Pastel, Pétale, Solarisé clair et sombre, Océan, Forêt, Contraste élevé, Rétro) et
//     ceux de l’utilisateur (« Créer mon thème ») : toutes les variables --o-* calculées, contrastes AA garantis, posées en
//     style sur <html>.
//   Partout : teintes des projets (--pc-*) et « en cours » (--o-encours) selon le ton. « Suivre le système » : Clair le
//   jour, Sombre la nuit. Choix gardé sur l'appareil (jacquard.palette) ; l'état complet (jacquard.themeEtat) est reposé
//   avant le premier affichage par web/theme-init.js.
// - Détails techniques (durée, tokens, modèle exact, compteurs) : masqués par défaut (classe .tech), visibles au survol
//   de leur ligne ou d'un toucher sur « i » ; réglage « Afficher les détails techniques ».
import { ic } from './icones.js'; // jeu d'icônes commun (V1 Jacquard)
import { deriverTheme, variablesCommunes, GALERIE_DERIVES, estHex, contraste } from '/teintes.js';
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem('jacquard.' + k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('jacquard.' + k, JSON.stringify(v)); } catch {} } };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// a : fond, panneau, carte, texte, accent, en attente, fini, échec (vignettes).
const ES = ['#ffc46b', '#79e0b5', '#ff7b8a'];
export const THEMES = { // écrits à la main (CSS)
  // Thèmes Jacquard (07/12, en option) : les teintes du logo d'origine, adoucies ; « en cours » = violet du logo.
  jacquard: { nom: 'Jacquard', idee: 'Sombre, aux couleurs du logo, adoucies', groupe: 'jacquard', ton: 'sombre', a: ['#15171d', '#1a1d25', '#222631', '#e7eaf0', '#94bde0', '#f0b46c', '#98d0a4', '#e79ba5'], vars: variablesCommunes('sombre', '#aaa1e6') },
  'jacquard-clair': { nom: 'Jacquard clair', idee: 'Blanc, aux couleurs du logo', groupe: 'jacquard', ton: 'clair', a: ['#ffffff', '#f4f6fa', '#eef1f6', '#171b23', '#33628f', '#8a5200', '#276443', '#a8323f'], vars: variablesCommunes('clair', '#5446b8') },
  sombre: { nom: 'Sombre', idee: 'Anthracite doux, accent bleu', groupe: 'sombres', ton: 'sombre', a: ['#1a1b1e', '#212226', '#2a2b30', '#e8e9ec', '#9fb2ff', ...ES] },
  clair: { nom: 'Clair', idee: 'Blanc net, accent bleu', groupe: 'clairs', ton: 'clair', a: ['#ffffff', '#f5f6f8', '#f0f1f4', '#1b1d22', '#3552d4', '#8a5200', '#1c7246', '#b8283a'] },
  gris: { nom: 'Gris', idee: 'Gris perle, calme', groupe: 'clairs', ton: 'clair', a: ['#eceef1', '#e1e4e8', '#f7f8f9', '#1d2025', '#45569e', '#7d4a00', '#175e39', '#a82535'] },
  nuit: { nom: 'Nuit', idee: 'Bleu nuit doux, accent ciel', groupe: 'sombres', ton: 'sombre', a: ['#151b2a', '#1b2234', '#232b40', '#e5eaf4', '#8fb4ff', '#ffcf86', '#86dfb9', '#ff9aa6'] },
  sauge: { nom: 'Sauge', idee: 'Vert sauge clair, reposant', groupe: 'clairs', ton: 'clair', a: ['#f2f5ef', '#e5ebe0', '#fbfcf9', '#1c241b', '#33704b', '#7f4c00', '#1d6b3f', '#ab2a36'] },
  sable: { nom: 'Sable', idee: 'Sable chaud, accent terre cuite', groupe: 'clairs', ton: 'clair', a: ['#f8f4ec', '#eee7d9', '#fffdf8', '#2a2219', '#a54b26', '#7f4e00', '#26683c', '#ad2b36'] },
  basalte: { nom: 'Basalte', idee: 'Gris minéral, pointe de vert-de-gris', groupe: 'sombres', ton: 'sombre', a: ['#0c1210', '#151b19', '#202524', '#ebf0ee', '#9fb2ff', ...ES] },
  titane: { nom: 'Titane', idee: 'Neutre pur, sans aucune teinte', groupe: 'sombres', ton: 'sombre', a: ['#101010', '#191919', '#242424', '#eeeeee', '#9fb2ff', ...ES] },
  ardoise: { nom: 'Ardoise', idee: 'Gris très légèrement froid', groupe: 'sombres', ton: 'sombre', a: ['#0d1116', '#161a1f', '#20242a', '#ebeff4', '#9fb2ff', ...ES] },
  amethyste: { nom: 'Améthyste', idee: 'Gris prune, accent violet', groupe: 'caractere', ton: 'sombre', a: ['#120f16', '#1b181f', '#25222a', '#f0edf3', '#c9a3f5', ...ES] },
  glacier: { nom: 'Glacier', idee: 'Gris d’acier, accent cyan glacé', groupe: 'caractere', ton: 'sombre', a: ['#0a1215', '#131b1e', '#1d2629', '#e9f0f2', '#73d8f0', ...ES] },
  cuivre: { nom: 'Cuivre', idee: 'Gris chaud, accent cuivré', groupe: 'caractere', ton: 'sombre', a: ['#140f0c', '#1d1815', '#28231f', '#f2edeb', '#e7a685', ...ES] },
};
export const ANCIENS = Object.fromEntries(['basalte', 'titane', 'ardoise', 'amethyste', 'glacier', 'cuivre'].map(k => [k, THEMES[k]]));
const DERIVES = Object.fromEntries(Object.entries(GALERIE_DERIVES).map(([id, g]) => { const r = deriverTheme(g.spec); return [id, { nom: g.nom, idee: g.idee, groupe: g.groupe, ton: r.ton, a: r.apercu, vars: r.vars, spec: g.spec }]; }));
const persos = () => (LS.get('themesPerso', []) || []).filter(t => t && t.id && t.spec && estHex(t.spec.fond) && estHex(t.spec.texte) && estHex(t.spec.accent));
const PERSOS = () => Object.fromEntries(persos().map(t => { const r = deriverTheme(t.spec); return [t.id, { nom: t.nom || 'Mon thème', idee: 'Créé par toi', groupe: 'perso', ton: r.ton, a: r.apercu, vars: r.vars, spec: t.spec }]; }));
export const tous = () => ({ ...THEMES, ...DERIVES, ...PERSOS() });
export const PAR_DEFAUT = 'sombre';
const GROUPES = [['clairs', 'Clairs'], ['sombres', 'Sombres'], ['jacquard', 'Jacquard'], ['caractere', 'Caractère'], ['perso', 'Mes thèmes']];
const sysClair = () => { try { return matchMedia('(prefers-color-scheme: light)').matches; } catch { return false; } };

// Pose un thème (sans le retenir) : attribut data-palette pour un thème CSS, variables en style pour un dérivé.
let posees = [...document.documentElement.style].filter(k => k.startsWith('--')); // posées par theme-init.js
function poser(id, t, varsForcees = null) {
  const r = document.documentElement, vars = varsForcees || t.vars || variablesCommunes(t.ton);
  r.dataset.palette = THEMES[id] && !varsForcees ? id : 'derive'; r.dataset.ton = t.ton;
  for (const k of posees) if (!(k in vars)) r.style.removeProperty(k);
  for (const [k, v] of Object.entries(vars)) r.style.setProperty(k, v);
  posees = Object.keys(vars);
  const fond = vars['--o-bg'] || t.a[0];
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute('content', fond));
  document.querySelectorAll('meta[name="color-scheme"]').forEach(m => m.setAttribute('content', t.ton === 'clair' ? 'light' : 'dark'));
  return { palette: r.dataset.palette, ton: t.ton, vars, fond };
}
// Applique un choix (« systeme » ou un identifiant) ; renvoie le choix retenu (inconnu → Sombre).
export function appliquerTheme(choix) {
  const T = tous();
  if (choix !== 'systeme' && !T[choix]) choix = PAR_DEFAUT;
  const id = choix === 'systeme' ? (sysClair() ? 'clair' : 'sombre') : choix;
  const e = poser(id, T[id]);
  document.documentElement.dataset.theme = choix;
  // Pour web/theme-init.js (avant le premier affichage) : l'état posé ; pour « système », les deux.
  LS.set('themeEtat', choix === 'systeme' ? { choix, parTon: { clair: { palette: 'clair', ton: 'clair', vars: variablesCommunes('clair'), fond: THEMES.clair.a[0] }, sombre: { palette: 'sombre', ton: 'sombre', vars: variablesCommunes('sombre'), fond: THEMES.sombre.a[0] } } } : { choix, ...e });
  return choix;
}
export const themeChoisi = () => { const c = LS.get('palette', PAR_DEFAUT); return c === 'systeme' || tous()[c] ? c : PAR_DEFAUT; };
export function choisirTheme(choix) { const c = appliquerTheme(choix); LS.set('palette', c); return c; }
try { matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (themeChoisi() === 'systeme') appliquerTheme('systeme'); }); } catch {}

export const detailsTech = () => !!LS.get('detailsTech', false);
export function montrerDetailsTech(v) { LS.set('detailsTech', !!v); document.documentElement.classList.toggle('tech-visible', !!v); }

appliquerTheme(themeChoisi());
document.documentElement.classList.toggle('tech-visible', detailsTech());

// « i » (téléphone, ou clic sur ordinateur) : montre / cache les détails techniques du message ou de la carte.
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-tech-i]'); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const hote = b.closest('.m-bot, .m-pli, .ag-l, .ec-l, .ec-f, .tech-hote') || b.parentElement;
  const on = hote.classList.toggle('tech-on'); b.setAttribute('aria-expanded', String(on));
}, true);
export const boutonTech = () => '<button type="button" class="tech-i" data-tech-i aria-expanded="false" title="Détails techniques : durée, tokens, modèle" aria-label="Détails techniques">i</button>';

// ---------- Taille du texte (07/12) ----------
// Attribut data-taille sur <html> (posé aussi par theme-init.js avant le premier affichage) ; le CSS en déduit --ech.
const TAILLES = [['compacte', 'Compacte'], ['normale', 'Normale'], ['grande', 'Grande']];
export const tailleChoisie = () => { const t = LS.get('taille', 'normale'); return TAILLES.some(([id]) => id === t) ? t : 'normale'; };
export function choisirTaille(t) { if (!TAILLES.some(([id]) => id === t)) t = 'normale'; LS.set('taille', t); document.documentElement.dataset.taille = t; return t; }

// ---------- Galerie (Réglages › Apparence) ----------
// Vignette : barre latérale, fil, une carte (texte, accent), points d'état (attente, fini, échec).
const vignette = a => `<span class="th-mini" aria-hidden="true" style="--m0:${a[0]};--m1:${a[1]};--m2:${a[2]};--m3:${a[3]};--m4:${a[4]};--m5:${a[5]};--m6:${a[6]};--m7:${a[7]}"><i class="th-side"><b></b><b></b><b></b></i><i class="th-card"><b></b><b></b></i><i class="th-dot"></i><i class="th-etats"><b></b><b></b><b></b></i></span>`;
const tuile = (id, t, choix) => `<div class="th-case"><button type="button" class="pal th-tuile ${choix === id ? 'on' : ''}" data-palette="${esc(id)}" aria-pressed="${choix === id}">${vignette(t.a)}<b>${esc(t.nom)}</b><span class="sub">${esc(t.idee)}</span></button>${t.groupe === 'perso' ? `<button type="button" class="th-suppr" data-th-suppr="${esc(id)}" title="Supprimer « ${esc(t.nom)} »" aria-label="Supprimer ce thème">×</button>` : ''}</div>`;
export function apparenceHtml() {
  const choix = themeChoisi(), T = tous();
  const sys = `<div class="th-case"><button type="button" class="pal th-tuile th-sys ${choix === 'systeme' ? 'on' : ''}" data-palette="systeme" aria-pressed="${choix === 'systeme'}"><span class="th-mini th-moitie" aria-hidden="true">${vignette(THEMES.clair.a)}${vignette(THEMES.sombre.a)}</span><b>Suivre le système</b><span class="sub">Clair le jour, Sombre la nuit</span></button></div>`;
  const rails = GROUPES.map(([g, nom]) => {
    const l = Object.entries(T).filter(([, t]) => t.groupe === g);
    if (g === 'perso') return `<div class="th-groupe"><div class="th-g-h"><b>${nom}</b><span class="muted">${l.length ? `${l.length}` : 'aucun pour l’instant'}</span><span class="grow"></span><button type="button" class="btn sm" data-th-creer>+ Créer mon thème</button></div>${l.length ? `<div class="th-rail" role="group" aria-label="${nom}">${l.map(([id, t]) => tuile(id, t, choix)).join('')}</div>` : ''}<div id="th-editeur" hidden></div></div>`;
    return `<div class="th-groupe"><div class="th-g-h"><b>${nom}</b><span class="muted">${l.length + (g === 'clairs' ? 1 : 0)}</span></div><div class="th-rail" role="group" aria-label="Thèmes ${nom.toLowerCase()}">${g === 'clairs' ? sys : ''}${l.map(([id, t]) => tuile(id, t, choix)).join('')}</div></div>`;
  }).join('');
  return `<p class="muted" style="margin-top:0">${Object.keys(T).length} thèmes : fais défiler, un clic l’applique tout de suite. Les couleurs des projets et des états (en attente, en cours, fini, échec) suivent chaque thème, toujours lisibles.</p>
    <div class="th-galerie">${rails}</div>
    <label class="reg-row"><span class="lbl">Palette du terminal</span>
      <select data-palette-terminal>${[['auto', 'Suivre Jacquard'], ['graphite', 'Graphite'], ['clair', 'Clair']].map(([id, nom]) => `<option value="${id}" ${LS.get('terminalPalette', 'auto') === id ? 'selected' : ''}>${nom}</option>`).join('')}</select>
    </label>
    <div class="reg-row"><span><span class="lbl">Taille du texte</span><div class="sub">Pour tout Jacquard : conversation, barre latérale, panneaux. Normale par défaut.</div></span><span class="taille-choix" role="group" aria-label="Taille du texte">${TAILLES.map(([id, nom]) => `<button type="button" data-taille="${id}" class="${tailleChoisie() === id ? 'on' : ''}" aria-pressed="${tailleChoisie() === id}">${nom}</button>`).join('')}</span></div>
    <label class="reg-row" style="cursor:pointer"><span><span class="lbl">Afficher les détails techniques</span><div class="sub">Durée, tokens lus et écrits, part de quota, modèle exact, compteurs. Désactivé : ils restent à portée, au survol de la ligne du haut d’une réponse (ordinateur) ou d’un toucher sur « i » (téléphone).</div></span><input type="checkbox" data-tech-toggle ${detailsTech() ? 'checked' : ''}></label>
    <p class="muted">Le thème et ces réglages sont gardés sur cet appareil.</p>`;
}
function marquer(el, c) { el.querySelectorAll('[data-palette]').forEach(x => { x.classList.toggle('on', x.dataset.palette === c); x.setAttribute('aria-pressed', String(x.dataset.palette === c)); }); }
export function brancherApparence(el) {
  const terminal = el.querySelector('[data-palette-terminal]');
  terminal.onchange = () => {
    LS.set('terminalPalette', terminal.value);
    document.documentElement.dataset.terminalPalette = terminal.value;
  };
  el.querySelectorAll('[data-palette]').forEach(b => b.onclick = () => marquer(el, choisirTheme(b.dataset.palette)));
  el.querySelectorAll('.taille-choix [data-taille]').forEach(b => b.onclick = () => { choisirTaille(b.dataset.taille); el.querySelectorAll('.taille-choix [data-taille]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); }); });
  const t = el.querySelector('[data-tech-toggle]'); if (t) t.onchange = () => montrerDetailsTech(t.checked);
  el.querySelectorAll('[data-th-suppr]').forEach(b => b.onclick = () => {
    const id = b.dataset.thSuppr; LS.set('themesPerso', persos().filter(x => x.id !== id));
    if (themeChoisi() === id || LS.get('palette') === id) choisirTheme(PAR_DEFAUT);
    redessiner(el);
  });
  const c = el.querySelector('[data-th-creer]'); if (c) c.onclick = () => editeur(el);
}
function redessiner(el) { const h = el.querySelector('h3')?.outerHTML || ''; el.innerHTML = h + apparenceHtml(); brancherApparence(el); }

// ---------- « Créer mon thème » ----------
// Quelques couleurs ; le reste est calculé (deriverTheme) avec les contrastes AA ; aperçu en direct sur toute l'appli.
const CHAMPS = [['fond', 'Fond'], ['surface', 'Cartes'], ['texte', 'Texte'], ['accent', 'Accent'], ['attn', 'En attente'], ['encours', 'En cours'], ['ok', 'Fini'], ['bad', 'Échec']];
function couleurActuelle(k) { const v = getComputedStyle(document.documentElement).getPropertyValue(k).trim(); return estHex(v) ? v : null; }
function editeur(el) {
  const z = el.querySelector('#th-editeur'); if (!z) return;
  const base = { fond: couleurActuelle('--o-bg') || '#1a1b1e', surface: couleurActuelle('--o-surface') || '#2a2b30', texte: couleurActuelle('--o-text') || '#e8e9ec', accent: couleurActuelle('--o-accent') || '#9fb2ff', attn: couleurActuelle('--o-attn') || '#f2d15c', encours: couleurActuelle('--o-encours') || '#93b6ff', ok: couleurActuelle('--o-ok') || '#79e0b5', bad: couleurActuelle('--o-bad') || '#ff7b8a' };
  z.hidden = false;
  z.innerHTML = `<div class="th-ed"><div class="th-ed-h"><b>Créer mon thème</b><span class="muted">L’aperçu s’applique à toute l’appli pendant que tu choisis.</span></div>
    <label class="th-ed-nom">Nom<input type="text" data-th-nom maxlength="40" value="Mon thème"></label>
    <div class="th-ed-g">${CHAMPS.map(([k, n]) => `<label class="th-ed-c"><input type="color" data-th-c="${k}" value="${base[k]}"><span>${n}</span><code data-th-v="${k}">${base[k]}</code></label>`).join('')}</div>
    <div class="th-ed-apercu" data-th-apercu></div>
    <ul class="th-ed-alertes" data-th-alertes aria-live="polite"></ul>
    <div class="th-ed-b"><button type="button" class="btn" data-th-annuler>Annuler</button><button type="button" class="btn primary" data-th-garder>Enregistrer et appliquer</button></div></div>`;
  const spec = () => Object.fromEntries(CHAMPS.map(([k]) => [k, z.querySelector(`[data-th-c="${k}"]`).value]));
  const maj = () => {
    const s = spec(), r = deriverTheme(s);
    poser('apercu', { ton: r.ton, a: r.apercu }, r.vars);
    CHAMPS.forEach(([k]) => { z.querySelector(`[data-th-v="${k}"]`).textContent = s[k]; });
    z.querySelector('[data-th-apercu]').innerHTML = `${vignette(r.apercu)}<span class="th-ed-cr">Texte sur fond : <b>${contraste(s.texte, s.fond).toFixed(1)}:1</b> · sur les cartes : <b>${contraste(s.texte, r.vars['--o-surface']).toFixed(1)}:1</b></span>`;
    z.querySelector('[data-th-alertes]').innerHTML = r.alertes.length ? r.alertes.map(a => `<li class="${a.grave ? 'grave' : ''}">${a.grave ? ic('alert') + ' ' : ''}${esc(a.msg)}</li>`).join('') : '<li class="ok">✓ Tout est lisible (contrastes AA).</li>';
    z.querySelector('[data-th-garder]').disabled = r.alertes.some(a => a.grave);
    return r;
  };
  z.querySelectorAll('[data-th-c]').forEach(i => i.oninput = maj);
  z.querySelector('[data-th-annuler]').onclick = () => { appliquerTheme(themeChoisi()); z.hidden = true; z.innerHTML = ''; };
  z.querySelector('[data-th-garder]').onclick = () => {
    if (maj().alertes.some(a => a.grave)) return;
    const id = 'perso-' + Date.now().toString(36), nom = z.querySelector('[data-th-nom]').value.trim() || 'Mon thème';
    LS.set('themesPerso', [...persos(), { id, nom, spec: spec() }]);
    choisirTheme(id); redessiner(el);
    el.querySelector(`[data-palette="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  maj(); z.scrollIntoView({ block: 'nearest' });
}
