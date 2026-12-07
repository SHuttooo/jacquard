// Calcul des formules d'un classeur (sous-ensemble courant d'Excel), sans dépendance. Sert à deux choses :
//  - écrire les valeurs calculées dans un .xlsx créé par Jacquard (tout lecteur, même sans recalcul, affiche les nombres ;
//    Excel recalcule de toute façon à l'ouverture : fullCalcOnLoad) ;
//  - afficher un classeur dans l'aperçu de Jacquard quand le fichier n'a pas de valeurs en cache (Excel XML 2003, CSV…).
// Une fonction inconnue donne #NOM? pour cette cellule seulement (la formule reste dans le fichier, intacte).
// Références R1C1 (Excel XML 2003) converties en A1 : r1c1VersA1.

export const ERR = { div0: '#DIV/0!', na: '#N/A', valeur: '#VALUE!', ref: '#REF!', nom: '#NAME?', num: '#NUM!', nul: '#NULL!' };
const err = e => ({ err: e });
const estErr = v => v != null && typeof v === 'object' && 'err' in v;
const estArr = v => v != null && typeof v === 'object' && Array.isArray(v.arr);

export const colLettres = n => { let s = ''; n = Number(n); while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
export const colIndex = l => { let n = 0; for (const c of String(l).toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64); return n; };
export const decouperRef = ref => { const m = String(ref).toUpperCase().replace(/\$/g, '').match(/^([A-Z]{1,3})(\d+)$/); return m ? { c: colIndex(m[1]), l: Number(m[2]) } : null; };
export const ref = (c, l) => `${colLettres(c)}${l}`;

// Dates Excel (système 1900) : nombre de jours depuis le 30/12/1899 (le faux 29/02/1900 d'Excel est compté par cette origine).
const ORIGINE = Date.UTC(1899, 11, 30);
export const dateVersSerie = (a, m, j) => (Date.UTC(a, m - 1, j) - ORIGINE) / 864e5;
export const serieVersDate = s => new Date(ORIGINE + Math.round(Number(s) * 864e5));
export function isoVersSerie(s) {
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const j = dateVersSerie(+m[1], +m[2], +m[3]);
  return j + ((+(m[4] || 0)) * 3600 + (+(m[5] || 0)) * 60 + (+(m[6] || 0))) / 86400;
}

// ---------- Analyse ----------
const RE_FEUILLE = /^(?:'((?:[^']|'')+)'|([A-Za-z_\u00C0-\u024F][\w.\u00C0-\u024F]*))!/;
const RE_CELLULE = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?::(\$?)([A-Za-z]{1,3})(\$?)(\d+))?(?![\w(.])/;
const RE_COLONNES = /^\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})(?![\w(])/;
const RE_FONCTION = /^((?:_xlfn\.|_xludf\.)?[A-Za-z][A-Za-z0-9_.]*)\s*\(/;
const RE_ERREUR = /^(#DIV\/0!|#N\/A|#VALUE!|#REF!|#NAME\?|#NUM!|#NULL!)/i;

function jetons(f) {
  const out = []; let i = 0; const s = String(f);
  while (i < s.length) {
    const c = s[i], reste = s.slice(i);
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"') { let j = i + 1, t = ''; while (j < s.length) { if (s[j] === '"') { if (s[j + 1] === '"') { t += '"'; j += 2; continue; } break; } t += s[j++]; } if (j >= s.length) throw new Error('chaîne non fermée'); out.push({ t: 'str', v: t }); i = j + 1; continue; }
    let m;
    if ((m = reste.match(/^(\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/)) && !/^[A-Za-z]/.test(reste.slice(m[0].length))) { out.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue; }
    if ((m = reste.match(RE_ERREUR))) { out.push({ t: 'err', v: m[1].toUpperCase() }); i += m[0].length; continue; }
    if (/[A-Za-z_'$\u00C0-\u024F]/.test(c)) {
      let feuille = null, k = 0;
      const mf = reste.match(RE_FEUILLE);
      if (mf) { feuille = mf[1] != null ? mf[1].replace(/''/g, "'") : mf[2]; k = mf[0].length; }
      const r2 = reste.slice(k);
      if (!feuille && (m = r2.match(RE_FONCTION))) { out.push({ t: 'fn', v: m[1].replace(/^_xl(fn|udf)\./i, '').toUpperCase() }); i += m[0].length; continue; }
      if ((m = r2.match(RE_CELLULE))) {
        const a = { c: colIndex(m[2]), l: Number(m[4]) };
        const b = m[6] ? { c: colIndex(m[6]), l: Number(m[8]) } : null;
        out.push({ t: 'ref', feuille, a, b }); i += k + m[0].length; continue;
      }
      if ((m = r2.match(RE_COLONNES))) { out.push({ t: 'ref', feuille, a: { c: colIndex(m[1]), l: 1 }, b: { c: colIndex(m[2]), l: 1048576 } }); i += k + m[0].length; continue; }
      if (!feuille && (m = r2.match(/^(TRUE|FALSE|VRAI|FAUX)(?![\w(])/i))) { out.push({ t: 'bool', v: /^(TRUE|VRAI)$/i.test(m[1]) }); i += m[0].length; continue; }
      if ((m = r2.match(/^[A-Za-z_\u00C0-\u024F][\w.\u00C0-\u024F]*/))) { out.push({ t: 'nom', v: m[0] }); i += k + m[0].length; continue; }
      throw new Error(`formule illisible près de « ${reste.slice(0, 12)} »`);
    }
    const op2 = s.slice(i, i + 2);
    if (['<=', '>=', '<>'].includes(op2)) { out.push({ t: 'op', v: op2 }); i += 2; continue; }
    if ('+-*/^&=<>%'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    if (c === '(' || c === ')') { out.push({ t: c }); i++; continue; }
    if (c === ',' || c === ';') { out.push({ t: ',' }); i++; continue; }
    if (c === '{') { // constante tableau {1,2;3,4}
      const j = s.indexOf('}', i); if (j < 0) throw new Error('accolade non fermée');
      const lignes = s.slice(i + 1, j).split(';').map(l => l.split(',').map(x => { x = x.trim(); if (/^".*"$/.test(x)) return x.slice(1, -1).replace(/""/g, '"'); if (/^(TRUE|FALSE)$/i.test(x)) return /TRUE/i.test(x); const n = Number(x); return Number.isFinite(n) ? n : x; }));
      out.push({ t: 'arr', v: lignes }); i = j + 1; continue;
    }
    throw new Error(`caractère inattendu « ${c} »`);
  }
  return out;
}

export function analyser(formule) {
  const t = jetons(String(formule).replace(/^=/, '')); let p = 0;
  const vu = () => t[p], pris = () => t[p++];
  const attendu = (type, v) => { const x = pris(); if (!x || x.t !== type || (v && x.v !== v)) throw new Error(`« ${v || type} » attendu`); return x; };
  const comparaison = () => { let g = concat(); while (vu()?.t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(vu().v)) { const op = pris().v; g = { k: 'bin', op, g, d: concat() }; } return g; };
  const concat = () => { let g = addition(); while (vu()?.t === 'op' && vu().v === '&') { pris(); g = { k: 'bin', op: '&', g, d: addition() }; } return g; };
  const addition = () => { let g = produit(); while (vu()?.t === 'op' && ['+', '-'].includes(vu().v)) { const op = pris().v; g = { k: 'bin', op, g, d: produit() }; } return g; };
  const produit = () => { let g = puissance(); while (vu()?.t === 'op' && ['*', '/'].includes(vu().v)) { const op = pris().v; g = { k: 'bin', op, g, d: puissance() }; } return g; };
  const puissance = () => { let g = unaire(); while (vu()?.t === 'op' && vu().v === '^') { pris(); g = { k: 'bin', op: '^', g, d: unaire() }; } return g; };
  const unaire = () => { if (vu()?.t === 'op' && ['-', '+'].includes(vu().v)) { const op = pris().v; const x = unaire(); return op === '-' ? { k: 'neg', x } : x; } return postfixe(); };
  const postfixe = () => { let x = primaire(); while (vu()?.t === 'op' && vu().v === '%') { pris(); x = { k: 'pct', x }; } return x; };
  const primaire = () => {
    const x = pris(); if (!x) throw new Error('formule incomplète');
    if (x.t === 'num' || x.t === 'str' || x.t === 'bool') return { k: 'val', v: x.v };
    if (x.t === 'err') return { k: 'val', v: err(x.v) };
    if (x.t === 'arr') return { k: 'val', v: { arr: x.v } };
    if (x.t === 'ref') return { k: 'ref', feuille: x.feuille, a: x.a, b: x.b };
    if (x.t === 'nom') return { k: 'nom', v: x.v };
    if (x.t === '(') { const e = comparaison(); attendu(')'); return e; }
    if (x.t === 'fn') {
      const args = [];
      if (vu()?.t !== ')') for (;;) { if (vu()?.t === ',' || vu()?.t === ')') args.push({ k: 'vide' }); else args.push(comparaison()); if (vu()?.t === ',') { pris(); continue; } break; }
      attendu(')');
      return { k: 'fn', nom: x.v, args };
    }
    throw new Error('formule illisible');
  };
  const e = comparaison();
  if (p < t.length) throw new Error('fin de formule inattendue');
  return e;
}

// ---------- Valeurs ----------
const num = v => {
  if (estErr(v)) return v;
  if (estArr(v)) return num(v.arr[0]?.[0]);
  if (v == null || v === '') return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  const s = String(v).trim().replace(/\s/g, '').replace(',', '.');
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?%?$/i.test(s)) return s.endsWith('%') ? Number(s.slice(0, -1)) / 100 : Number(s);
  const d = isoVersSerie(String(v)); if (d != null) return d;
  return err(ERR.valeur);
};
export function texteGeneral(v) {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'VRAI' : 'FAUX';
  if (typeof v === 'number') { if (!Number.isFinite(v)) return '#NUM!'; let s = Math.abs(v) >= 1e15 || (v !== 0 && Math.abs(v) < 1e-9) ? v.toExponential(9).replace(/\.?0+e/, 'E') : String(Number(v.toPrecision(15))); return s.replace('.', ','); }
  if (estErr(v)) return v.err;
  return String(v);
}
const txt = v => (estErr(v) ? v : estArr(v) ? txt(v.arr[0]?.[0]) : texteGeneral(v));
const bool = v => { if (estErr(v)) return v; if (estArr(v)) return bool(v.arr[0]?.[0]); if (typeof v === 'boolean') return v; if (v == null || v === '') return false; if (typeof v === 'number') return v !== 0; if (/^(true|vrai)$/i.test(v)) return true; if (/^(false|faux)$/i.test(v)) return false; return err(ERR.valeur); };
const plat = args => { const out = []; for (const a of args) { if (estArr(a)) for (const l of a.arr) for (const x of l) out.push({ x, ref: true }); else out.push({ x: a, ref: false }); } return out; };
const premiereErr = l => l.find(estErr);
function comparer(a, b) {
  // Ordre d'Excel : nombres < textes < booléens ; vide = 0 face à un nombre, "" face à un texte.
  const rang = v => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 0);
  if (a == null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b == null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  if (rang(a) !== rang(b)) return rang(a) - rang(b);
  if (typeof a === 'string') { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
  return a < b ? -1 : a > b ? 1 : 0;
}
// Applique f élément par élément quand un argument est un tableau (calcul « matriciel » de SOMMEPROD, etc.).
function lever(vals, f) {
  const tabs = vals.filter(estArr);
  if (!tabs.length) return f(...vals);
  const L = Math.max(...tabs.map(t => t.arr.length)), C = Math.max(...tabs.map(t => t.arr[0]?.length || 0));
  const pick = (v, i, j) => { if (!estArr(v)) return v; const a = v.arr; const r = a.length === 1 ? a[0] : a[i]; if (!r) return err(ERR.na); return r.length === 1 ? r[0] : (j < r.length ? r[j] : err(ERR.na)); };
  const arr = [];
  for (let i = 0; i < L; i++) { const l = []; for (let j = 0; j < C; j++) l.push(f(...vals.map(v => pick(v, i, j)))); arr.push(l); }
  return { arr };
}
function binaire(op, a, b) {
  return lever([a, b], (x, y) => {
    if (estErr(x)) return x; if (estErr(y)) return y;
    if (op === '&') return texteGeneral(x) + texteGeneral(y);
    if (['=', '<>', '<', '>', '<=', '>='].includes(op)) { const c = comparer(x, y); return { '=': c === 0, '<>': c !== 0, '<': c < 0, '>': c > 0, '<=': c <= 0, '>=': c >= 0 }[op]; }
    const p = num(x), q = num(y); if (estErr(p)) return p; if (estErr(q)) return q;
    switch (op) {
      case '+': return p + q; case '-': return p - q; case '*': return p * q;
      case '/': return q === 0 ? err(ERR.div0) : p / q;
      case '^': { const r = Math.pow(p, q); return Number.isFinite(r) ? r : err(ERR.num); }
    }
    return err(ERR.valeur);
  });
}
// Critère de NB.SI / SOMME.SI : ">=10", "<>", "abc*", 5…
function critere(c) {
  if (estArr(c)) c = c.arr[0]?.[0];
  if (typeof c === 'number' || typeof c === 'boolean') return v => comparer(v ?? null, c) === 0 && v != null;
  const s = String(c ?? ''); const m = s.match(/^(<=|>=|<>|=|<|>)?([\s\S]*)$/); const op = m[1] || '='; let cible = m[2];
  const n = cible !== '' && Number.isFinite(Number(cible.replace(',', '.'))) ? Number(cible.replace(',', '.')) : null;
  const d = n == null ? isoVersSerie(cible) : null;
  if (n != null || d != null) { const k = n ?? d; return v => { if (typeof v !== 'number') { if (op === '<>') return true; return false; } const r = comparer(v, k); return { '=': r === 0, '<>': r !== 0, '<': r < 0, '>': r > 0, '<=': r <= 0, '>=': r >= 0 }[op]; }; }
  if (cible === '') return op === '<>' ? v => v != null && v !== '' : v => v == null || v === '';
  const joker = /[*?]/.test(cible) ? new RegExp('^' + cible.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?') + '$', 'i') : null;
  const eg = v => (joker ? joker.test(texteGeneral(v)) : texteGeneral(v).toLowerCase() === cible.toLowerCase());
  if (op === '=') return v => typeof v === 'string' && eg(v);
  if (op === '<>') return v => !(typeof v === 'string' && eg(v));
  return v => typeof v === 'string' && { '<': comparer(v, cible) < 0, '>': comparer(v, cible) > 0, '<=': comparer(v, cible) <= 0, '>=': comparer(v, cible) >= 0 }[op];
}
const cellulesDe = v => (estArr(v) ? v.arr.flat() : [v]);
const arrondir = (x, n, mode = 'proche') => { const f = Math.pow(10, n); const y = x * f; const r = mode === 'haut' ? Math.sign(y) * Math.ceil(Math.abs(y) - 1e-9) : mode === 'bas' ? Math.sign(y) * Math.floor(Math.abs(y) + 1e-9) : Math.sign(y) * Math.round(Math.abs(y) + 1e-9); return r / f; };
const finDeMois = (s, mois) => { const d = serieVersDate(s); return dateVersSerie(d.getUTCFullYear(), d.getUTCMonth() + 2 + mois, 0); };
const ajouterMois = (s, mois) => { const d = serieVersDate(s); const a = d.getUTCFullYear(), m = d.getUTCMonth() + mois; const dernier = new Date(Date.UTC(a, m + 1, 0)).getUTCDate(); return (Date.UTC(a, m, Math.min(d.getUTCDate(), dernier)) - ORIGINE) / 864e5; };

const n1 = f => (...a) => { const x = num(a[0]); return estErr(x) ? x : f(x, ...a.slice(1)); };
const LEVEES = new Set(['YEAR', 'MONTH', 'DAY', 'ABS', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'INT', 'TRUNC', 'LEFT', 'RIGHT', 'MID', 'LEN', 'UPPER', 'LOWER', 'TRIM', 'VALUE', 'ISBLANK', 'ISNUMBER', 'ISTEXT', 'ISERROR', 'N', 'NOT', 'EDATE', 'EOMONTH', 'WEEKDAY', 'SIGN', 'MOD', 'SQRT', 'POWER', 'DATE', 'TEXT', 'EXACT']);
const FONCTIONS = {
  SUM: (...a) => { let s = 0; for (const { x, ref } of plat(a)) { if (estErr(x)) return x; if (ref) { if (typeof x === 'number') s += x; } else { const n = num(x); if (estErr(n)) return n; s += n; } } return s; },
  PRODUCT: (...a) => { let s = 1, vu = false; for (const { x, ref } of plat(a)) { if (estErr(x)) return x; if (ref && typeof x !== 'number') continue; const n = num(x); if (estErr(n)) return n; s *= n; vu = true; } return vu ? s : 0; },
  AVERAGE: (...a) => { let s = 0, n = 0; for (const { x, ref } of plat(a)) { if (estErr(x)) return x; if (ref && typeof x !== 'number') continue; const v = num(x); if (estErr(v)) return v; s += v; n++; } return n ? s / n : err(ERR.div0); },
  MIN: (...a) => { const l = []; for (const { x, ref } of plat(a)) { if (estErr(x)) return x; if (ref && typeof x !== 'number') continue; const v = num(x); if (estErr(v)) return v; l.push(v); } return l.length ? Math.min(...l) : 0; },
  MAX: (...a) => { const l = []; for (const { x, ref } of plat(a)) { if (estErr(x)) return x; if (ref && typeof x !== 'number') continue; const v = num(x); if (estErr(v)) return v; l.push(v); } return l.length ? Math.max(...l) : 0; },
  COUNT: (...a) => plat(a).filter(({ x, ref }) => typeof x === 'number' || (!ref && !estErr(num(x)) && x != null)).length,
  COUNTA: (...a) => plat(a).filter(({ x }) => x != null && x !== '').length,
  COUNTBLANK: (...a) => plat(a).filter(({ x }) => x == null || x === '').length,
  SUMPRODUCT: (...a) => {
    const tabs = a.map(v => (estArr(v) ? v.arr : [[v]]));
    const L = tabs[0].length, C = tabs[0][0]?.length || 0;
    if (tabs.some(t => t.length !== L || (t[0]?.length || 0) !== C)) return err(ERR.valeur);
    let s = 0;
    for (let i = 0; i < L; i++) for (let j = 0; j < C; j++) { let p = 1; for (const t of tabs) { const x = t[i][j]; if (estErr(x)) return x; p *= typeof x === 'number' ? x : typeof x === 'boolean' && a.length === 1 ? 0 : typeof x === 'boolean' ? (x ? 1 : 0) : 0; } s += p; }
    return s;
  },
  SUMIF: (plage, c, somme) => { const k = critere(c), p = cellulesDe(plage), s = somme ? cellulesDe(somme) : p; let t = 0; p.forEach((v, i) => { if (k(v) && typeof s[i] === 'number') t += s[i]; }); return t; },
  COUNTIF: (plage, c) => { const k = critere(c); return cellulesDe(plage).filter(v => k(v)).length; },
  AVERAGEIF: (plage, c, somme) => { const k = critere(c), p = cellulesDe(plage), s = somme ? cellulesDe(somme) : p; let t = 0, n = 0; p.forEach((v, i) => { if (k(v) && typeof s[i] === 'number') { t += s[i]; n++; } }); return n ? t / n : err(ERR.div0); },
  SUMIFS: (somme, ...pc) => { const s = cellulesDe(somme); const ok = s.map(() => true); for (let i = 0; i + 1 < pc.length; i += 2) { const k = critere(pc[i + 1]); cellulesDe(pc[i]).forEach((v, j) => { if (!k(v)) ok[j] = false; }); } return s.reduce((t, v, j) => t + (ok[j] && typeof v === 'number' ? v : 0), 0); },
  COUNTIFS: (...pc) => { let ok = null; for (let i = 0; i + 1 < pc.length; i += 2) { const k = critere(pc[i + 1]); const l = cellulesDe(pc[i]); ok = ok || l.map(() => true); l.forEach((v, j) => { if (!k(v)) ok[j] = false; }); } return (ok || []).filter(Boolean).length; },
  AVERAGEIFS: (somme, ...pc) => { const s = cellulesDe(somme); const ok = s.map(() => true); for (let i = 0; i + 1 < pc.length; i += 2) { const k = critere(pc[i + 1]); cellulesDe(pc[i]).forEach((v, j) => { if (!k(v)) ok[j] = false; }); } const l = s.filter((v, j) => ok[j] && typeof v === 'number'); return l.length ? l.reduce((a, b) => a + b, 0) / l.length : err(ERR.div0); },
  MAXIFS: (somme, ...pc) => { const s = cellulesDe(somme); const ok = s.map(() => true); for (let i = 0; i + 1 < pc.length; i += 2) { const k = critere(pc[i + 1]); cellulesDe(pc[i]).forEach((v, j) => { if (!k(v)) ok[j] = false; }); } const l = s.filter((v, j) => ok[j] && typeof v === 'number'); return l.length ? Math.max(...l) : 0; },
  MINIFS: (somme, ...pc) => { const s = cellulesDe(somme); const ok = s.map(() => true); for (let i = 0; i + 1 < pc.length; i += 2) { const k = critere(pc[i + 1]); cellulesDe(pc[i]).forEach((v, j) => { if (!k(v)) ok[j] = false; }); } const l = s.filter((v, j) => ok[j] && typeof v === 'number'); return l.length ? Math.min(...l) : 0; },
  AND: (...a) => { let r = true; for (const { x, ref } of plat(a)) { if (ref && (x == null || typeof x === 'string')) continue; const b = bool(x); if (estErr(b)) return b; r = r && b; } return r; },
  OR: (...a) => { let r = false; for (const { x, ref } of plat(a)) { if (ref && (x == null || typeof x === 'string')) continue; const b = bool(x); if (estErr(b)) return b; r = r || b; } return r; },
  NOT: x => { const b = bool(x); return estErr(b) ? b : !b; },
  ROUND: (x, n = 0) => { const a = num(x), b = num(n); return estErr(a) ? a : estErr(b) ? b : arrondir(a, Math.trunc(b)); },
  ROUNDUP: (x, n = 0) => { const a = num(x), b = num(n); return estErr(a) ? a : estErr(b) ? b : arrondir(a, Math.trunc(b), 'haut'); },
  ROUNDDOWN: (x, n = 0) => { const a = num(x), b = num(n); return estErr(a) ? a : estErr(b) ? b : arrondir(a, Math.trunc(b), 'bas'); },
  INT: n1(x => Math.floor(x)), TRUNC: n1(x => Math.trunc(x)), ABS: n1(x => Math.abs(x)), SIGN: n1(x => Math.sign(x)),
  SQRT: n1(x => (x < 0 ? err(ERR.num) : Math.sqrt(x))), PI: () => Math.PI,
  MOD: (a, b) => { const x = num(a), y = num(b); if (estErr(x)) return x; if (estErr(y)) return y; return y === 0 ? err(ERR.div0) : x - y * Math.floor(x / y); },
  POWER: (a, b) => binaire('^', a, b),
  CEILING: (a, b = 1) => { const x = num(a), y = num(b); if (estErr(x)) return x; if (estErr(y)) return y; return y === 0 ? 0 : Math.ceil(x / y - 1e-12) * y; },
  FLOOR: (a, b = 1) => { const x = num(a), y = num(b); if (estErr(x)) return x; if (estErr(y)) return y; return y === 0 ? err(ERR.div0) : Math.floor(x / y + 1e-12) * y; },
  YEAR: n1(x => serieVersDate(x).getUTCFullYear()), MONTH: n1(x => serieVersDate(x).getUTCMonth() + 1), DAY: n1(x => serieVersDate(x).getUTCDate()),
  WEEKDAY: (s, t = 1) => { const x = num(s); if (estErr(x)) return x; const d = serieVersDate(x).getUTCDay(); return Number(t) === 2 ? ((d + 6) % 7) + 1 : Number(t) === 3 ? (d + 6) % 7 : d + 1; },
  DATE: (a, m, j) => { const x = num(a), y = num(m), z = num(j); if (estErr(x)) return x; if (estErr(y)) return y; if (estErr(z)) return z; return (Date.UTC(x < 1900 ? x + 1900 : x, y - 1, z) - ORIGINE) / 864e5; },
  TODAY: () => { const d = new Date(); return dateVersSerie(d.getFullYear(), d.getMonth() + 1, d.getDate()); },
  NOW: () => { const d = new Date(); return dateVersSerie(d.getFullYear(), d.getMonth() + 1, d.getDate()) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400; },
  EDATE: (s, m) => { const x = num(s), y = num(m); if (estErr(x)) return x; if (estErr(y)) return y; return ajouterMois(Math.floor(x), Math.trunc(y)); },
  EOMONTH: (s, m) => { const x = num(s), y = num(m); if (estErr(x)) return x; if (estErr(y)) return y; return finDeMois(Math.floor(x), Math.trunc(y)); },
  DAYS: (f, d) => { const x = num(f), y = num(d); if (estErr(x)) return x; if (estErr(y)) return y; return Math.floor(x) - Math.floor(y); },
  CONCATENATE: (...a) => { let s = ''; for (const v of a) { const t = txt(v); if (estErr(t)) return t; s += t; } return s; },
  CONCAT: (...a) => { let s = ''; for (const { x } of plat(a)) { if (estErr(x)) return x; s += texteGeneral(x); } return s; },
  TEXTJOIN: (sep, vide, ...a) => { const l = []; for (const { x } of plat(a)) { if (estErr(x)) return x; const t = texteGeneral(x); if (t === '' && bool(vide) === true) continue; l.push(t); } return l.join(texteGeneral(sep)); },
  LEFT: (s, n = 1) => { const t = txt(s), k = num(n); if (estErr(t)) return t; if (estErr(k)) return k; return t.slice(0, k); },
  RIGHT: (s, n = 1) => { const t = txt(s), k = num(n); if (estErr(t)) return t; if (estErr(k)) return k; return k <= 0 ? '' : t.slice(-k); },
  MID: (s, d, n) => { const t = txt(s), a = num(d), k = num(n); if (estErr(t)) return t; if (estErr(a)) return a; if (estErr(k)) return k; return t.substr(a - 1, k); },
  LEN: s => { const t = txt(s); return estErr(t) ? t : t.length; },
  UPPER: s => { const t = txt(s); return estErr(t) ? t : t.toUpperCase(); },
  LOWER: s => { const t = txt(s); return estErr(t) ? t : t.toLowerCase(); },
  TRIM: s => { const t = txt(s); return estErr(t) ? t : t.trim().replace(/ +/g, ' '); },
  EXACT: (a, b) => txt(a) === txt(b),
  VALUE: s => num(typeof s === 'string' ? s : txt(s)),
  N: v => (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : estErr(v) ? v : 0),
  TEXT: (v, f) => { const x = num(v); if (estErr(x)) return typeof v === 'string' ? v : x; return formaterNombre(x, txt(f)); },
  ISBLANK: v => v == null, ISNUMBER: v => typeof v === 'number', ISTEXT: v => typeof v === 'string', ISERROR: v => estErr(v), ISNA: v => estErr(v) && v.err === ERR.na,
  VLOOKUP: (cle, table, col, approx = true) => {
    if (!estArr(table)) return err(ERR.na); const c = num(col); if (estErr(c)) return c; const t = table.arr;
    if (c < 1 || c > (t[0]?.length || 0)) return err(ERR.ref);
    if (bool(approx) === false || approx === 0) { const i = t.findIndex(l => comparer(l[0], cle) === 0 && l[0] != null); return i < 0 ? err(ERR.na) : t[i][c - 1]; }
    let k = -1; for (let i = 0; i < t.length; i++) { if (t[i][0] == null) continue; if (comparer(t[i][0], cle) <= 0) k = i; else break; } return k < 0 ? err(ERR.na) : t[k][c - 1];
  },
  HLOOKUP: (cle, table, l, approx = true) => { if (!estArr(table)) return err(ERR.na); const t = table.arr; const tr = { arr: t[0].map((_, j) => t.map(r => r[j])) }; return FONCTIONS.VLOOKUP(cle, tr, l, approx); },
  INDEX: (table, l, c) => { const t = estArr(table) ? table.arr : [[table]]; let i = num(l ?? 1), j = num(c ?? 1); if (estErr(i)) return i; if (estErr(j)) return j; if (t.length === 1 && c == null) { j = i; i = 1; } if (i < 1 || j < 1 || i > t.length || j > (t[0]?.length || 0)) return err(ERR.ref); return t[i - 1][j - 1]; },
  MATCH: (cle, plage, type = 1) => { const l = cellulesDe(plage); const k = num(type); if (k === 0) { const kk = critere(typeof cle === 'string' ? cle : cle); const i = l.findIndex(v => (typeof cle === 'string' ? kk(v) : comparer(v, cle) === 0 && v != null)); return i < 0 ? err(ERR.na) : i + 1; } let r = -1; for (let i = 0; i < l.length; i++) { if (l[i] == null) continue; const c = comparer(l[i], cle); if (k > 0 ? c <= 0 : c >= 0) r = i; else break; } return r < 0 ? err(ERR.na) : r + 1; },
  XLOOKUP: (cle, plage, retour, absent) => { const l = cellulesDe(plage), r = cellulesDe(retour); const i = l.findIndex(v => comparer(v, cle) === 0 && v != null); return i < 0 ? (absent !== undefined ? absent : err(ERR.na)) : r[i]; },
  CHOOSE: (i, ...a) => { const k = num(i); if (estErr(k)) return k; return k >= 1 && k <= a.length ? a[Math.trunc(k) - 1] : err(ERR.valeur); },
};
// Noms français (fichiers écrits à la main par un agent) : même fonction.
const FR = { SOMME: 'SUM', MOYENNE: 'AVERAGE', NB: 'COUNT', NBVAL: 'COUNTA', 'NB.VIDE': 'COUNTBLANK', SOMMEPROD: 'SUMPRODUCT', 'SOMME.SI': 'SUMIF', 'SOMME.SI.ENS': 'SUMIFS', 'NB.SI': 'COUNTIF', 'NB.SI.ENS': 'COUNTIFS', SI: 'IF', SIERREUR: 'IFERROR', ET: 'AND', OU: 'OR', NON: 'NOT', ARRONDI: 'ROUND', 'ARRONDI.SUP': 'ROUNDUP', 'ARRONDI.INF': 'ROUNDDOWN', ENT: 'INT', ANNEE: 'YEAR', MOIS: 'MONTH', JOUR: 'DAY', AUJOURDHUI: 'TODAY', MAINTENANT: 'NOW', MOIS_DECALER: 'EDATE', 'MOIS.DECALER': 'EDATE', 'FIN.MOIS': 'EOMONTH', CONCATENER: 'CONCATENATE', GAUCHE: 'LEFT', DROITE: 'RIGHT', STXT: 'MID', NBCAR: 'LEN', MAJUSCULE: 'UPPER', MINUSCULE: 'LOWER', SUPPRESPACE: 'TRIM', CNUM: 'VALUE', TEXTE: 'TEXT', RECHERCHEV: 'VLOOKUP', RECHERCHEH: 'HLOOKUP', EQUIV: 'MATCH', ESTVIDE: 'ISBLANK', ESTNUM: 'ISNUMBER', ESTTEXTE: 'ISTEXT', ESTERREUR: 'ISERROR', PRODUIT: 'PRODUCT', MOD: 'MOD', RACINE: 'SQRT', 'PLAFOND': 'CEILING', 'PLANCHER': 'FLOOR', CHOISIR: 'CHOOSE' };
export const FONCTIONS_CONNUES = [...Object.keys(FONCTIONS), 'IF', 'IFERROR', 'IFNA', 'IFS', 'SWITCH'];

// classeur : { feuilles: [{ nom, cellules: Map('A1' → { v, f }) }] }. Rend { valeur(feuille, ref), calculer() }.
export function creerCalcul(classeur) {
  const parNom = new Map(classeur.feuilles.map(f => [f.nom.toLowerCase(), f]));
  const memo = new Map(), enCours = new Set(), arbres = new Map();
  const arbre = f => { if (!arbres.has(f)) { try { arbres.set(f, analyser(f)); } catch (e) { arbres.set(f, { k: 'val', v: err(ERR.nom), erreur: e.message }); } } return arbres.get(f); };
  function cellule(feuille, c, l) {
    const cle = `${feuille.nom}!${c},${l}`;
    if (memo.has(cle)) return memo.get(cle);
    const x = feuille.cellules.get(ref(c, l));
    if (!x) return null;
    if (!x.f) return x.v ?? null;
    if (enCours.has(cle)) return err(ERR.ref); // référence circulaire
    enCours.add(cle);
    let v;
    try { v = evaluer(arbre(x.f), feuille, { c, l }); } catch { v = err(ERR.valeur); }
    enCours.delete(cle);
    if (estArr(v)) v = v.arr[0]?.[0] ?? null;
    if (v == null) v = 0;
    memo.set(cle, v);
    return v;
  }
  function plage(feuille, a, b) {
    if (!b) return cellule(feuille, a.c, a.l);
    let l1 = Math.min(a.l, b.l), l2 = Math.max(a.l, b.l); const c1 = Math.min(a.c, b.c), c2 = Math.max(a.c, b.c);
    // Colonnes entières (A:A) ou plages très longues : bornées à la dernière ligne remplie.
    const derniere = Math.max(0, ...[...feuille.cellules.keys()].map(k => decouperRef(k)?.l || 0));
    l2 = Math.min(l2, Math.max(derniere, l1));
    const arr = [];
    for (let l = l1; l <= l2; l++) { const r = []; for (let c = c1; c <= c2; c++) r.push(cellule(feuille, c, l)); arr.push(r); }
    return { arr };
  }
  function evaluer(n, feuille, ici) {
    switch (n.k) {
      case 'val': return n.v;
      case 'vide': return null;
      case 'nom': return err(ERR.nom);
      case 'ref': { const f = n.feuille ? parNom.get(n.feuille.toLowerCase()) : feuille; if (!f) return err(ERR.ref); return plage(f, n.a, n.b); }
      case 'neg': return lever([evaluer(n.x, feuille, ici)], x => { const v = num(x); return estErr(v) ? v : -v; });
      case 'pct': return lever([evaluer(n.x, feuille, ici)], x => { const v = num(x); return estErr(v) ? v : v / 100; });
      case 'bin': return binaire(n.op, evaluer(n.g, feuille, ici), evaluer(n.d, feuille, ici));
      case 'fn': {
        const nom = FR[n.nom] || n.nom;
        const ev = a => evaluer(a, feuille, ici);
        if (nom === 'IF') { const c = ev(n.args[0]); if (estArr(c)) return lever([c, ev(n.args[1] || { k: 'val', v: true }), n.args[2] ? ev(n.args[2]) : false], (x, a, b) => { const k = bool(x); return estErr(k) ? k : k ? a : b; }); const k = bool(c); if (estErr(k)) return k; return k ? (n.args[1] ? ev(n.args[1]) : true) : (n.args[2] ? ev(n.args[2]) : false); }
        if (nom === 'IFERROR' || nom === 'IFNA') { const v = ev(n.args[0]); if (estArr(v)) { const s = ev(n.args[1]); return lever([v, s], (x, y) => (estErr(x) && (nom === 'IFERROR' || x.err === ERR.na) ? y : x)); } return estErr(v) && (nom === 'IFERROR' || v.err === ERR.na) ? ev(n.args[1]) : v; }
        if (nom === 'IFS') { for (let i = 0; i + 1 < n.args.length; i += 2) { const k = bool(ev(n.args[i])); if (estErr(k)) return k; if (k) return ev(n.args[i + 1]); } return err(ERR.na); }
        if (nom === 'SWITCH') { const v = ev(n.args[0]); for (let i = 1; i + 1 < n.args.length; i += 2) if (comparer(v, ev(n.args[i])) === 0) return ev(n.args[i + 1]); return n.args.length % 2 === 0 ? ev(n.args.at(-1)) : err(ERR.na); }
        if (nom === 'ROW') return n.args[0]?.k === 'ref' ? n.args[0].a.l : ici.l;
        if (nom === 'COLUMN') return n.args[0]?.k === 'ref' ? n.args[0].a.c : ici.c;
        const f = FONCTIONS[nom]; if (!f) return err(ERR.nom);
        const args = n.args.map(ev);
        return LEVEES.has(nom) ? lever(args.map(a => (a === null ? null : a)), f) : f(...args);
      }
    }
    return err(ERR.valeur);
  }
  return {
    valeur: (feuille, r) => { const f = parNom.get(String(feuille).toLowerCase()); const p = decouperRef(r); return f && p ? cellule(f, p.c, p.l) : err(ERR.ref); },
    // Toutes les formules : Map(feuille → Map(ref → valeur)) ; erreurs comptées.
    calculer() {
      const out = new Map(); const erreurs = [];
      for (const f of classeur.feuilles) {
        const m = new Map(); out.set(f.nom, m);
        for (const [r, x] of f.cellules) if (x.f) { const p = decouperRef(r); const v = cellule(f, p.c, p.l); m.set(r, v); if (estErr(v)) erreurs.push({ feuille: f.nom, ref: r, formule: x.f, erreur: v.err, detail: arbres.get(x.f)?.erreur || null }); }
      }
      return { valeurs: out, erreurs };
    },
  };
}
export { estErr, estArr };

// ---------- R1C1 (Excel XML 2003) → A1 ----------
// ligne, colonne : position (1-based) de la cellule qui porte la formule.
export function r1c1VersA1(formule, ligne, colonne) {
  let out = '', i = 0; const s = String(formule);
  const conv = (m, abs, rel, ici) => (abs != null ? { v: Number(abs), abs: true } : { v: ici + (rel != null ? Number(rel) : 0), abs: false });
  while (i < s.length) {
    if (s[i] === '"') { const j = s.indexOf('"', i + 1); let k = j; while (k >= 0 && s[k + 1] === '"') k = s.indexOf('"', k + 2); const fin = k < 0 ? s.length : k + 1; out += s.slice(i, fin); i = fin; continue; }
    if (s[i] === "'") { const j = s.indexOf("'!", i + 1); if (j > 0) { out += s.slice(i, j + 2); i = j + 2; continue; } }
    const avant = out.slice(-1);
    const m = s.slice(i).match(/^R(?:\[(-?\d+)\]|(\d+))?C(?:\[(-?\d+)\]|(\d+))?(?![A-Za-z0-9_(.])/);
    if (m && !/[A-Za-z0-9_.]/.test(avant)) {
      const L = conv(m, m[2], m[1], ligne), C = conv(m, m[4], m[3], colonne);
      if (L.v < 1 || C.v < 1) out += '#REF!';
      else out += `${C.abs ? '$' : ''}${colLettres(C.v)}${L.abs ? '$' : ''}${L.v}`;
      i += m[0].length; continue;
    }
    out += s[i++];
  }
  // Noms de feuilles non ASCII ou avec espaces : entre apostrophes (forme toujours acceptée par Excel).
  return out.replace(/(^|[=(,;:+\-*/^&<>\s])([A-Za-z_\u00C0-\u024F][\w.\u00C0-\u024F]*)!/g, (t, a, nom) => (/^[A-Za-z_][\w.]*$/.test(nom) ? t : `${a}'${nom}'!`));
}

// ---------- Formats de nombre (affichage en français) ----------
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
export const FORMATS_INTEGRES = { 0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 14: 'dd/mm/yyyy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'hh:mm', 21: 'hh:mm:ss', 22: 'dd/mm/yyyy hh:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 44: '_-* #,##0.00\\ "€"_-;\\-* #,##0.00\\ "€"_-;_-* "-"??\\ "€"_-;_-@_-', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 49: '@' };
export const estFormatDate = f => { const s = String(f || '').replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ''); return /[dy]|m{3,}/i.test(s) || (/h|s/i.test(s) && /:/.test(s)) || (/m/i.test(s) && /[dyhs]/i.test(s)); };
const groupes = s => s.replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
export function formaterNombre(v, format) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return texteGeneral(v);
  let f = String(format || 'General');
  if (/^general$/i.test(f) || f === '@') return texteGeneral(v);
  const sections = []; { let cur = '', q = false; for (let i = 0; i < f.length; i++) { const c = f[i]; if (c === '"') q = !q; if (c === '\\' && !q) { cur += c + (f[i + 1] || ''); i++; continue; } if (c === ';' && !q) { sections.push(cur); cur = ''; continue; } cur += c; } sections.push(cur); }
  let sec = sections[0], signe = v < 0 ? '-' : '';
  if (v < 0 && sections[1] != null) { sec = sections[1]; signe = ''; } else if (v === 0 && sections[2] != null) sec = sections[2];
  sec = sec.replace(/\[(Red|Black|Blue|Green|White|Yellow|Magenta|Cyan|Rouge|Noir|Bleu|Vert|Color\d+|\$[^\]]*)\]/gi, (m, x) => (x.startsWith('$') ? (x.slice(1).split('-')[0] || '') : ''));
  const litteral = s => s.replace(/_./g, ' ').replace(/\*./g, '').replace(/"([^"]*)"/g, '$1').replace(/\\(.)/g, '$1');
  if (estFormatDate(sec)) {
    const d = serieVersDate(v), j = d.getUTCDate(), m = d.getUTCMonth(), a = d.getUTCFullYear(), h = d.getUTCHours(), mi = d.getUTCMinutes(), se = d.getUTCSeconds();
    const p2 = n => String(n).padStart(2, '0');
    let out = '', i = 0; const t = sec;
    const prochainEstMinute = (k) => { const reste = t.slice(k).replace(/"[^"]*"/g, ''); return /^[^dmyhs]*s/i.test(reste); };
    let apresH = false;
    while (i < t.length) {
      const c = t[i], low = c.toLowerCase();
      if (c === '"') { const k = t.indexOf('"', i + 1); out += t.slice(i + 1, k < 0 ? t.length : k); i = k < 0 ? t.length : k + 1; continue; }
      if (c === '\\') { out += t[i + 1] || ''; i += 2; continue; }
      if ('dmyhs'.includes(low)) {
        let n = 1; while (t[i + n]?.toLowerCase() === low) n++;
        if (low === 'y') out += n <= 2 ? p2(a % 100) : String(a);
        else if (low === 'd') out += n === 1 ? j : n === 2 ? p2(j) : n === 3 ? JOURS[d.getUTCDay()].slice(0, 3) + '.' : JOURS[d.getUTCDay()];
        else if (low === 'h') { out += n === 1 ? h : p2(h); apresH = true; }
        else if (low === 's') out += n === 1 ? se : p2(se);
        else if (low === 'm') { if (apresH || prochainEstMinute(i + n)) { out += n === 1 ? mi : p2(mi); apresH = false; } else out += n === 1 ? m + 1 : n === 2 ? p2(m + 1) : n === 3 ? MOIS[m].slice(0, 4).replace(/\.?$/, '.') : n === 5 ? MOIS[m][0] : MOIS[m]; }
        i += n; continue;
      }
      if (c === '_' || c === '*') { i += 2; out += c === '_' ? ' ' : ''; continue; }
      if (c === '[') { const k = t.indexOf(']', i); i = k < 0 ? t.length : k + 1; continue; }
      out += c; i++;
    }
    return out.replace(/\s+$/, '');
  }
  let x = Math.abs(v);
  const pct = /%/.test(sec.replace(/"[^"]*"/g, '')); if (pct) x *= 100;
  const m = sec.replace(/"[^"]*"|\\./g, s => '\u0000'.repeat(s.length)).match(/[#0?,.\s\u00a0]*[0#?][#0?,.]*/);
  if (!m) return signe + litteral(sec);
  const motif = sec.slice(m.index, m.index + m[0].length).trim();
  const avant = litteral(sec.slice(0, m.index)), apres = litteral(sec.slice(m.index + m[0].length));
  const dec = (motif.split('.')[1] || '').replace(/[^0#?]/g, '').length;
  const decMin = (motif.split('.')[1] || '').replace(/[^0]/g, '').length;
  let s = x.toFixed(dec);
  if (dec > decMin) s = s.replace(new RegExp(`0{1,${dec - decMin}}$`), '').replace(/\.$/, '');
  let [e, d2] = s.split('.');
  if (/,/.test(motif.split('.')[0])) e = groupes(e);
  const zeros = (motif.split('.')[0].match(/0/g) || []).length; if (e === '0' && zeros === 0) e = '';
  return (signe && (Number(s) !== 0) ? signe : '') + avant + e + (d2 ? ',' + d2 : '') + apres.replace(/^\s*%/, '%');
}
