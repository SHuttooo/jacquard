// Teintes de Jacquard (30/11, « 50 nuances de bleu et de noir » : l’utilisateur veut de la couleur). Module PUR (aucun accès au
// document) : importé par l'interface (themes.js, couleurs.js) et par les bancs Node (contrastes).
// - Calcul des contrastes (WCAG 2) et mélange de couleurs.
// - deriverTheme(spec) : un thème complet (toutes les variables --o-*) à partir de quelques couleurs (fond, texte,
//   accent, et au choix surface + teintes des états), en garantissant l'AA : texte secondaire, texte discret, accent,
//   états et « en cours » ≥ 4.5:1 sur le fond, le panneau et une carte. Sert à la galerie et à « Créer mon thème ».
// - Couleurs des projets : 12 teintes harmonieuses, chacune en version « sur fond sombre » et « sur fond clair »
//   (≥ 4.5:1 dans tous les thèmes), attribuées de façon stable (hachage de l'identifiant) ou choisies par l’utilisateur.

// ---------- Couleurs ----------
const hex = s => { s = String(s || '').trim().replace('#', ''); if (s.length === 3) s = s.split('').map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(s.slice(i, i + 2), 16) || 0); };
const versHex = c => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const estHex = s => /^#?[0-9a-f]{6}$/i.test(String(s || '').trim());
export const melanger = (a, b, t) => { const x = hex(a), y = hex(b); return versHex(x.map((v, i) => v + (y[i] - v) * t)); };
export const luminance = c => { const [r, g, b] = hex(c).map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contraste = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const rgba = (c, a) => `rgba(${hex(c).join(',')},${a})`;
// Rapproche c de « vers » (pas de 3 %) jusqu'à atteindre le contraste demandé sur chacun des fonds.
export function assurer(c, fonds, cible, vers) {
  for (let t = 0; t <= 1.0001; t += 0.03) { const x = melanger(c, vers, Math.min(1, t)); if (fonds.every(f => contraste(x, f) >= cible)) return x; }
  return vers;
}

// ---------- Couleurs des projets ----------
// s : sur fond sombre ; c : sur fond clair. Teintes réparties sur le cercle, saturation et clarté proches.
export const PALETTE_PROJETS = [
  { id: 'rouge', nom: 'Rouge', s: '#ff9a9a', c: '#b42318' },
  { id: 'orange', nom: 'Orange', s: '#ffa868', c: '#a8460a' },
  { id: 'ambre', nom: 'Ambre', s: '#f2c457', c: '#805a00' },
  { id: 'olive', nom: 'Olive', s: '#c9d570', c: '#566610' },
  { id: 'vert', nom: 'Vert', s: '#8ade9a', c: '#236c37' },
  { id: 'sarcelle', nom: 'Sarcelle', s: '#62d8cb', c: '#0d6961' },
  { id: 'cyan', nom: 'Cyan', s: '#74d4f2', c: '#0a6884' },
  { id: 'bleu', nom: 'Bleu', s: '#98b9ff', c: '#2b55c9' },
  { id: 'indigo', nom: 'Indigo', s: '#b0b0ff', c: '#4a43c9' },
  { id: 'violet', nom: 'Violet', s: '#d2aaf8', c: '#7537aa' },
  { id: 'rose', nom: 'Rose', s: '#f8a2cf', c: '#a8216e' },
  { id: 'brun', nom: 'Brun', s: '#ddb994', c: '#825128' },
];
const IDS = PALETTE_PROJETS.map(p => p.id);
// Teinte d'un projet : son choix (colonne couleur), sinon une teinte stable tirée de son identifiant.
export function couleurAuto(id) { let h = 0; for (const ch of String(id || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0; return IDS[h % IDS.length]; }
export const couleurDe = p => p && IDS.includes(p.couleur) ? p.couleur : couleurAuto(p?.id);
export const teinteProjet = (id, ton) => { const t = PALETTE_PROJETS.find(x => x.id === id) || PALETTE_PROJETS[0]; return ton === 'clair' ? t.c : t.s; };

// Variables posées dans tous les thèmes : teintes des projets (selon le ton) et « en cours » (bleu), sauf si le thème
// donne la sienne.
export function variablesCommunes(ton, encours) {
  const v = {};
  for (const t of PALETTE_PROJETS) v['--pc-' + t.id] = ton === 'clair' ? t.c : t.s;
  v['--o-encours'] = encours || (ton === 'clair' ? '#2b55c9' : '#93b6ff');
  return v;
}

// ---------- Thème dérivé ----------
const DEFAUTS = {
  sombre: { attn: '#ffc46b', ok: '#79e0b5', bad: '#ff7b8a', encours: '#93b6ff' },
  clair: { attn: '#8a5200', ok: '#1c7246', bad: '#b8283a', encours: '#2b55c9' },
};
// spec : { fond, texte, accent, surface?, attn?, ok?, bad?, encours? } (couleurs #rrggbb).
export function deriverTheme(spec) {
  const F = spec.fond, T = spec.texte, alertes = [];
  const clair = luminance(F) > luminance(T);
  const ton = clair ? 'clair' : 'sombre', d = DEFAUTS[ton];
  const ctxt = contraste(T, F);
  if (ctxt < 4.5) alertes.push({ grave: true, quoi: 'texte', msg: `Texte illisible sur ce fond (${ctxt.toFixed(1)}:1, il faut au moins 4.5:1)` });
  else if (ctxt < 7) alertes.push({ quoi: 'texte', msg: `Texte un peu pâle sur ce fond (${ctxt.toFixed(1)}:1 ; 7:1 conseillé)` });
  const m = t => melanger(F, T, t);
  const bg = F, bg2 = m(clair ? 0.045 : 0.045);
  const surface = spec.surface && estHex(spec.surface) ? spec.surface : clair ? melanger(F, '#ffffff', 0.65) : m(0.085);
  const s2 = m(clair ? 0.085 : 0.13), s3 = m(clair ? 0.14 : 0.19);
  const fondsTexte = [bg, bg2, surface, s2];
  if (spec.surface && contraste(T, surface) < 4.5) alertes.push({ grave: true, quoi: 'surface', msg: `Texte illisible sur les cartes (${contraste(T, surface).toFixed(1)}:1)` });
  const text2 = assurer(melanger(T, F, 0.26), fondsTexte, 4.6, T);
  const muted = assurer(melanger(T, F, 0.42), [bg, bg2, surface], 4.6, T);
  const fondsAccent = [bg, bg2, surface];
  const accent = assurer(spec.accent, fondsAccent, 4.5, T);
  if (accent.toLowerCase() !== String(spec.accent).toLowerCase()) alertes.push({ quoi: 'accent', msg: `Accent trop proche du fond (${contraste(spec.accent, bg).toFixed(1)}:1) : renforcé pour rester lisible` });
  const surAccent = contraste(accent, '#ffffff') >= contraste(accent, '#101014') ? '#ffffff' : '#101014';
  const etat = (k, nom) => { const c0 = spec[k] && estHex(spec[k]) ? spec[k] : d[k]; const c = assurer(c0, [bg, surface, s2], 4.5, T); if (spec[k] && c.toLowerCase() !== c0.toLowerCase()) alertes.push({ quoi: k, msg: `${nom} trop pâle sur ce fond : renforcé` }); return c; };
  const attn = etat('attn', 'Couleur « en attente »'), ok = etat('ok', 'Couleur « fini »'), bad = etat('bad', 'Couleur « échec »'), encours = etat('encours', 'Couleur « en cours »');
  const vars = {
    '--o-bg': bg, '--o-bg-2': bg2, '--o-surface': surface, '--o-surface-2': s2, '--o-surface-3': s3,
    '--o-line': m(clair ? 0.10 : 0.10), '--o-line-2': m(clair ? 0.20 : 0.22), '--o-track': m(clair ? 0.12 : 0.15),
    '--o-text': T, '--o-text-2': text2, '--o-muted': muted,
    '--o-accent': accent, '--o-accent-hi': melanger(accent, T, 0.25), '--o-accent-deep': melanger(accent, F, 0.25),
    '--o-accent-line': rgba(accent, 0.5), '--o-accent-soft': rgba(accent, clair ? 0.11 : 0.15), '--o-on-accent': surAccent,
    '--o-attn': attn, '--o-attn-line': rgba(attn, 0.42), '--o-ok': ok, '--o-bad': bad, '--o-bad-line': rgba(bad, 0.42),
    ...variablesCommunes(ton, encours),
  };
  return { ton, vars, alertes, apercu: [bg, bg2, surface, T, accent, attn, ok, bad] };
}

// ---------- Galerie : thèmes dérivés (en plus des 12 thèmes écrits à la main dans style.css et themes.css) ----------
export const GALERIE_DERIVES = {
  pastel: { nom: 'Pastel', idee: 'Lavande tendre, accent mauve', groupe: 'clairs', spec: { fond: '#f7f2fc', surface: '#fdfbff', texte: '#2a2236', accent: '#7a4fb5', ok: '#256645', attn: '#8a5a00', bad: '#b03256' } },
  rose: { nom: 'Pétale', idee: 'Rose poudré, accent framboise', groupe: 'clairs', spec: { fond: '#fdf1f4', surface: '#fffafb', texte: '#2e1b21', accent: '#b2365a' } },
  'solarise-clair': { nom: 'Solarisé clair', idee: 'Crème et bleu, l’éditeur bien connu', groupe: 'clairs', spec: { fond: '#fdf6e3', surface: '#fffbef', texte: '#073642', accent: '#1f6fb2', ok: '#5c6b00', attn: '#8a5d00', bad: '#c0302b' } },
  ocean: { nom: 'Océan', idee: 'Bleu profond, accent turquoise', groupe: 'sombres', spec: { fond: '#0d2230', texte: '#e3f1f7', accent: '#4fd1c5', attn: '#ffcf7a', ok: '#8fe3a8', bad: '#ff9b9b', encours: '#8cc4ff' } },
  foret: { nom: 'Forêt', idee: 'Vert sous-bois, accent mousse', groupe: 'sombres', spec: { fond: '#132019', texte: '#e3eee5', accent: '#93d68e', attn: '#f3c770', ok: '#9be3b0', bad: '#ff9a92' } },
  'solarise-sombre': { nom: 'Solarisé sombre', idee: 'Bleu pétrole, accents doux', groupe: 'sombres', spec: { fond: '#002b36', texte: '#eee8d5', accent: '#3bb3a9', attn: '#e0b341', ok: '#a5c25c', bad: '#f78c87', encours: '#79b8f0' } },
  contraste: { nom: 'Contraste élevé', idee: 'Noir et blanc francs, accent jaune', groupe: 'caractere', spec: { fond: '#000000', surface: '#111111', texte: '#ffffff', accent: '#ffd400', attn: '#ffb020', ok: '#4dff9a', bad: '#ff6b6b', encours: '#7cc4ff' } },
  retro: { nom: 'Rétro', idee: 'Terminal à phosphore vert', groupe: 'caractere', spec: { fond: '#0b140c', texte: '#c9f5c4', accent: '#7cff79', attn: '#ffd166', ok: '#7cff79', bad: '#ff8c7a', encours: '#8fd3ff' } },
};
