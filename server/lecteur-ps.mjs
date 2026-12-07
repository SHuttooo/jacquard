// Lecteur PowerShell du garde (01/12/2026, Q104-Q106) — NOYAU : importé par server/garde.mjs.
//
// Avant : pour une commande PowerShell, le garde cherchait les « chemins » avec une expression sur TOUT le texte. Un motif
// de Select-String ou de -match ('^(\d\d)/(10|11|12)/2026') donnait « \d\d » ou « /(10 », pris pour des chemins hors des
// dossiers de travail : la lecture d'une discussion était refusée net, même après l'accord de l’utilisateur.
//
// Maintenant : la commande est découpée comme PowerShell la lit (chaînes '…' et "…", here-strings, commentaires, accent
// grave, blocs { }, groupes ( ) et $( ), tubes, « ; »), puis seules les VRAIES commandes de suppression sont retenues
// (Remove-Item et ses alias, Clear-Content, [IO.File]::Delete…), avec leur argument chemin (-Path, -LiteralPath ou le
// premier argument positionnel). Les variables posées dans la même commande ($tmp = Join-Path $env:TEMP 'x') sont
// suivies ; ce qui ne se calcule pas (sous-commande, $_, variable inconnue) donne une cible INCONNUE : le garde demande
// alors l'accord (jamais un passage libre). Un texte que le lecteur ne sait pas lire (guillemet ouvert, construction
// dynamique : Invoke-Expression, & $x, -EncodedCommand…) rend lisible: false : le garde garde son ancienne règle.
//
// Rien ici ne lit le disque ni ne lance quoi que ce soit : fonctions pures, testées par scripts/test-garde-pc-ps.mjs.
import { posix, win32 } from 'node:path';

const KEYWORDS = new Set('if elseif else foreach for while do until switch try catch finally trap function filter return throw break continue param begin process end data dynamicparam exit in'.split(' '));
// Commandes qui suppriment (noms et alias PowerShell, sans casse).
export const SUPPR_PS = new Set(['remove-item', 'ri', 'rm', 'rmdir', 'del', 'erase', 'rd', 'clear-content', 'clc', 'clear-item', 'cli', 'remove-itemproperty', 'rp']);
// Programmes qui reçoivent une autre commande en texte : illisibles s'ils portent une suppression.
const RELAIS = /^(cmd|cmd\.exe|powershell|powershell\.exe|pwsh|pwsh\.exe|bash|bash\.exe|sh|wsl|wsl\.exe|start-process|saps|start|invoke-expression|iex|invoke-command|icm|start-job|sajb|start-threadjob)$/i;
const TEXTE_SUPPR = /\b(rm|rmdir|del|erase|rd|Remove-Item|ri|Clear-Content|unlink|shred|Delete|rimraf)\b|\bgit\s+(clean|reset\s+--hard)|\/(MIR|PURGE)\b/i;
// Paramètres de Remove-Item (et alias) qui prennent une valeur ; les autres sont des interrupteurs.
const P_VALEUR = ['path', 'literalpath', 'pspath', 'lp', 'filter', 'include', 'exclude', 'erroraction', 'ea', 'warningaction', 'wa', 'informationaction', 'infa', 'errorvariable', 'ev', 'warningvariable', 'wv', 'informationvariable', 'iv', 'outvariable', 'ov', 'outbuffer', 'ob', 'pipelinevariable', 'pv', 'credential', 'stream', 'name'];
const P_SWITCH = ['recurse', 'force', 'whatif', 'wi', 'confirm', 'cf', 'verbose', 'vb', 'debug', 'db', 'usetransaction', 'usetx', 'deletekey'];
const P_CHEMIN = new Set(['path', 'literalpath', 'pspath', 'lp']);
const OPT_NEW_ITEM = { valeurs: [...P_VALEUR, 'itemtype', 'type', 'value'] };

// ---------------------------------------------------------------- Découpage
// Jeton : { t: 'mot' | 'op', v, brut, cite: "'" | '"' | null, dyn, vars:[noms] }
export function decouperPS(src) {
  const s = String(src ?? ''); const out = []; let i = 0; let illisible = null;
  const fin = c => c === undefined;
  const sep = c => /[\s;|&(){},=<>]/.test(c);
  while (i < s.length && !illisible) {
    const c = s[i];
    if (c === '\r' || c === ' ' || c === '\t') { i++; continue; }
    if (c === '\n') { out.push({ t: 'op', v: ';' }); i++; continue; }
    if (c === '`' && s[i + 1] === '\n') { i += 2; continue; }
    if (c === '`' && s[i + 1] === '\r' && s[i + 2] === '\n') { i += 3; continue; }
    if (c === '<' && s[i + 1] === '#') { const e = s.indexOf('#>', i + 2); if (e < 0) { illisible = 'commentaire <# non fermé'; break; } i = e + 2; continue; }
    if (c === '#') { while (i < s.length && s[i] !== '\n') i++; continue; }
    // Here-strings @' … '@ et @" … "@ (fin en début de ligne).
    if (c === '@' && (s[i + 1] === "'" || s[i + 1] === '"') && /^[ \t]*\r?\n/.test(s.slice(i + 2))) {
      const q = s[i + 1]; const debut = s.indexOf('\n', i + 2) + 1;
      const m = new RegExp(`\\r?\\n${q}@`).exec(s.slice(debut - 1));
      if (!m) { illisible = 'here-string non fermée'; break; }
      const corps = s.slice(debut, debut - 1 + m.index);
      out.push(motCite(corps, q)); i = debut - 1 + m.index + m[0].length; continue;
    }
    if (c === "'") {
      let j = i + 1, v = '';
      for (;;) { if (j >= s.length) { illisible = "guillemet ' non fermé"; break; } if (s[j] === "'") { if (s[j + 1] === "'") { v += "'"; j += 2; continue; } break; } v += s[j++]; }
      if (illisible) break;
      out.push({ t: 'mot', v, brut: s.slice(i, j + 1), cite: "'", dyn: false, vars: [] }); i = j + 1;
      collerSuite(); continue;
    }
    if (c === '"') {
      let j = i + 1, v = '', prof = 0;
      for (;;) {
        if (j >= s.length) { illisible = 'guillemet " non fermé'; break; }
        const d = s[j];
        if (d === '`' && j + 1 < s.length) { v += d + s[j + 1]; j += 2; continue; }
        if (d === '$' && s[j + 1] === '(') { prof++; v += '$('; j += 2; continue; }
        if (prof && d === '(') { prof++; v += d; j++; continue; }
        if (prof && d === ')') { prof--; v += d; j++; continue; }
        if (!prof && d === '"') { if (s[j + 1] === '"') { v += '`"'; j += 2; continue; } break; }
        v += d; j++;
      }
      if (illisible) break;
      out.push(motCite(v, '"', s.slice(i, j + 1))); i = j + 1;
      collerSuite(); continue;
    }
    // Opérateurs.
    if (s.startsWith('&&', i) || s.startsWith('||', i)) { out.push({ t: 'op', v: s.slice(i, i + 2) }); i += 2; continue; }
    if (s.startsWith('$(', i) || s.startsWith('@(', i) || s.startsWith('@{', i)) { out.push({ t: 'op', v: s.slice(i, i + 2) }); i += 2; continue; }
    if (';|(){},'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    if (c === '&') { out.push({ t: 'op', v: '&' }); i++; continue; }
    // Redirections : 2>&1, *>, >>, 2>, >.
    const rd = /^(\d|\*)?>>?(&\d)?/.exec(s.slice(i));
    if (rd && (c === '>' || /[\d*]/.test(c))) { out.push({ t: 'op', v: 'redir', brut: rd[0] }); i += rd[0].length; continue; }
    if (c === '<') { out.push({ t: 'op', v: '<' }); i++; continue; }
    if (c === '=' || ((c === '+' || c === '-' || c === '*' || c === '/' || c === '%') && s[i + 1] === '=' && /\s/.test(s[i - 1] || ' '))) { const n = c === '=' ? 1 : 2; out.push({ t: 'op', v: s.slice(i, i + n) }); i += n; continue; }
    // Mot nu : jusqu'à un séparateur ; l'accent grave protège le caractère suivant ; [Type]::Membre(…) reste d'un bloc
    // jusqu'à la parenthèse (le groupe qui suit est lu à part, comme un appel de méthode).
    let j = i, v = '';
    while (j < s.length) {
      const d = s[j];
      if (d === '`' && j + 1 < s.length) { v += s[j + 1]; j += 2; continue; }
      if (d === '[' ) { const e = s.indexOf(']', j); if (e > 0 && !/[\s;|]/.test(s.slice(j, e))) { v += s.slice(j, e + 1); j = e + 1; continue; } }
      if (d === '$' && s[j + 1] === '{') { const e = s.indexOf('}', j); if (e > 0) { v += s.slice(j, e + 1); j = e + 1; continue; } }
      if (d === '"' || d === "'") break;
      if (sep(d)) { if (d === '=' && /^-/.test(v)) { /* -Param:valeur n'utilise pas « = » */ } break; }
      v += d; j++;
    }
    if (j === i) { i++; continue; }
    out.push(motNu(v, s.slice(i, j))); i = j;
    collerSuite();
  }
  return { jetons: out, illisible };

  // Mot collé à une chaîne (C:\a\"b c"\d, -Path:'x') : réunis en un seul mot, dynamique si l'un l'est.
  function collerSuite() {
    while (i < s.length && !/[\s;|&(){},=<>]/.test(s[i]) && !illisible) {
      const prec = out.pop(); let suite;
      if (s[i] === "'") { let j = i + 1, v = ''; for (;;) { if (j >= s.length) { illisible = "guillemet ' non fermé"; return; } if (s[j] === "'") { if (s[j + 1] === "'") { v += "'"; j += 2; continue; } break; } v += s[j++]; } suite = { v, brut: s.slice(i, j + 1), dyn: false, vars: [] }; i = j + 1; }
      else if (s[i] === '"') { let j = i + 1, v = ''; for (;;) { if (j >= s.length) { illisible = 'guillemet " non fermé'; return; } if (s[j] === '`' && j + 1 < s.length) { v += s[j] + s[j + 1]; j += 2; continue; } if (s[j] === '"') break; v += s[j++]; } suite = motCite(v, '"', s.slice(i, j + 1)); i = j + 1; }
      else { let j = i, v = ''; while (j < s.length && !/[\s;|&(){},=<>"']/.test(s[j])) { if (s[j] === '`' && j + 1 < s.length) { v += s[j + 1]; j += 2; continue; } v += s[j++]; } suite = motNu(v, s.slice(i, j)); i = j; }
      out.push({ t: 'mot', v: prec.v + suite.v, brut: prec.brut + suite.brut, cite: prec.cite || suite.cite || null, dyn: prec.dyn || suite.dyn, vars: [...(prec.vars || []), ...(suite.vars || [])], parts: [...(prec.parts || [prec]), ...(suite.parts || [suite])] });
    }
  }
}
function varsDe(v) { return [...String(v).matchAll(/\$(?:\{([^}]+)\}|((?:env|script|global|local|private|using):)?([A-Za-z_][\w]*|_|\?|\^|\$))/g)].map(m => (m[1] || (m[2] || '') + m[3])); }
function motCite(v, q, brut = null) {
  if (q === "'") return { t: 'mot', v, brut: brut ?? `'${v}'`, cite: "'", dyn: false, vars: [] };
  const sousCmd = /\$\(/.test(v.replace(/`./g, ''));
  return { t: 'mot', v, brut: brut ?? `"${v}"`, cite: '"', dyn: sousCmd || varsDe(v.replace(/`./g, '')).length > 0, sousCmd, vars: varsDe(v.replace(/`./g, '')) };
}
function motNu(v, brut) { const vars = varsDe(v); return { t: 'mot', v, brut, cite: null, dyn: vars.length > 0, vars }; }

// ---------------------------------------------------------------- Commandes
// Rend { lisible, raison?, commandes: [{ nom, args: [jeton|{groupe}], pipe: index dans le tube, tube: id }], affectations }
// Un argument « groupe » = ( … ) ou $( … ) : { groupe: [jetons], dyn: true }.
export function lirePS(src) {
  const { jetons, illisible } = decouperPS(src);
  if (illisible) return { lisible: false, raison: illisible, commandes: [], affectations: [], methodes: [] };
  const commandes = [], affectations = [], methodes = [];
  let illis = null, tubeId = 0;
  // Lit une suite d'instructions jusqu'à « fermant » (')' ou '}') ; rend l'indice après le fermant.
  function instructions(k, fermant) {
    while (k < jetons.length) {
      const j = jetons[k];
      if (j.t === 'op' && j.v === fermant) return k + 1;
      if (j.t === 'op' && (j.v === ';' || j.v === '&&' || j.v === '||')) { k++; continue; }
      if (j.t === 'op' && j.v === '@{') { k = sauterAccolades(k + 1); continue; }
      const k2 = instruction(k, fermant);
      k = k2 > k ? k2 : k + 1;              // parenthèse ou accolade en trop : on avance quand même
    }
    return k;
  }
  function instruction(k, fermant) {
    let j = jetons[k];
    // Mots-clés : if / foreach / while… : leurs ( ) et { } contiennent des instructions.
    if (j.t === 'mot' && !j.cite && KEYWORDS.has(j.v.toLowerCase())) {
      const kw = j.v.toLowerCase(); k++;
      if (kw === 'function' || kw === 'filter') { if (jetons[k]?.t === 'mot') k++; }
      if (kw === 'foreach' && jetons[k]?.v === '(') {
        // foreach ($x in $liste) : $x prend des valeurs inconnues.
        const m = jetons[k + 1]; if (m?.t === 'mot' && /^\$/.test(m.v)) affectations.push({ nom: nomVar(m.v), valeur: null });
      }
      return k;
    }
    // Affectation : $x = …, $x += … (la partie droite est une instruction).
    if (j.t === 'mot' && !j.cite && /^\$[\w:{}]+$/.test(j.v) && jetons[k + 1]?.t === 'op' && /^[+\-*/%]?=$/.test(jetons[k + 1].v)) {
      const nom = nomVar(j.v), op = jetons[k + 1].v; k += 2;
      const debut = k; const k2 = pipeline(k, fermant);
      affectations.push({ nom, valeur: op === '=' ? jetons.slice(debut, k2) : null, ordre: commandes.length });
      return k2;
    }
    return pipeline(k, fermant);
  }
  function pipeline(k, fermant) {
    const tube = ++tubeId; let pos = 0;
    for (;;) {
      k = element(k, fermant, tube, pos++);
      const j = jetons[k];
      if (j && j.t === 'op' && j.v === '|') { k++; continue; }
      return k;
    }
  }
  // Un élément de tube : une commande (nom + arguments) ou une expression.
  function element(k, fermant, tube, pos) {
    const j = jetons[k];
    if (!j) return k;
    if (j.t === 'op' && (j.v === ';' || j.v === fermant || j.v === '&&' || j.v === '||' || j.v === '|')) return k;
    // Appel par & ou . : nom calculé = illisible ; nom écrit en clair = commande ordinaire.
    let nomJ = null, k0 = k;
    if (j.t === 'op' && j.v === '&' || (j.t === 'mot' && j.v === '.' && !j.cite)) {
      const n = jetons[k + 1];
      if (!n || n.t !== 'mot' || n.dyn || /^\$/.test(n.v)) { illis = illis || 'appel d’une commande calculée (& $x)'; }
      else { nomJ = n; k += 2; }
    } else if (j.t === 'mot' && !j.cite && !/^[$\[\d@-]/.test(j.v) && !/^[+\-*/%!.]/.test(j.v)) { nomJ = j; k++; }
    if (!nomJ) return expression(k0, fermant);
    const cmd = { nom: nomJ.v.toLowerCase().replace(/\.exe$/i, ''), nomBrut: nomJ.v, args: [], tube, pos, ordre: commandes.length };
    commandes.push(cmd);
    while (k < jetons.length) {
      const a = jetons[k];
      if (a.t === 'op' && (a.v === ';' || a.v === '|' || a.v === '&&' || a.v === '||' || a.v === fermant || a.v === '}' || a.v === ')')) break;
      if (a.t === 'op' && (a.v === '(' || a.v === '$(' || a.v === '@(')) { const debut = k + 1; const k2 = instructions(k + 1, ')'); cmd.args.push({ t: 'groupe', groupe: jetons.slice(debut, k2 - 1), dyn: true }); k = k2; continue; }
      if (a.t === 'op' && a.v === '@{') { k = sauterAccolades(k + 1); cmd.args.push({ t: 'table', dyn: true }); continue; }
      if (a.t === 'op' && a.v === '{') { const k2 = instructions(k + 1, '}'); cmd.args.push({ t: 'bloc', dyn: true }); k = k2; continue; }
      if (a.t === 'op' && a.v === 'redir') { k += 2; continue; }
      if (a.t === 'op' && a.v === ',') { cmd.args.push({ t: 'virgule' }); k++; continue; }
      if (a.t === 'op') { k++; continue; }
      cmd.args.push(a); k++;
    }
    return k;
  }
  // Expression ($x.Delete(), [IO.File]::Delete('…'), "texte" -match '…', (cmd)…) : on y relève les appels de méthode
  // qui suppriment et les groupes (qui peuvent contenir des commandes).
  function expression(k, fermant) {
    while (k < jetons.length) {
      const a = jetons[k];
      if (a.t === 'op' && (a.v === ';' || a.v === '|' || a.v === '&&' || a.v === '||' || a.v === fermant)) return k;
      if (a.t === 'op' && (a.v === '}' || a.v === ')')) return k;
      if (a.t === 'op' && (a.v === '(' || a.v === '$(' || a.v === '@(')) {
        const prec = jetons[k - 1];
        const debut = k + 1; const k2 = instructions(k + 1, ')');
        if (prec && prec.t === 'mot' && /(::|\.)(Delete|DeleteDirectory|DeleteFile|Remove|Empty|Truncate|WriteAllText|WriteAllBytes|WriteAllLines|Move|Replace)$/i.test(prec.v)) {
          methodes.push({ nom: prec.v, args: jetons.slice(debut, k2 - 1), cible: prec.v.replace(/(::|\.)\w+$/, '') });
        }
        k = k2; continue;
      }
      if (a.t === 'op' && a.v === '@{') { k = sauterAccolades(k + 1); continue; }
      if (a.t === 'op' && a.v === '{') { k = instructions(k + 1, '}'); continue; }
      k++;
    }
    return k;
  }
  // Table @{ clé = valeur } : des données, pas des commandes (une clé « rm » n'est pas une suppression).
  function sauterAccolades(k) { let p = 1; while (k < jetons.length && p) { const t = jetons[k]; if (t.t === 'op' && (t.v === '{' || t.v === '@{')) p++; else if (t.t === 'op' && t.v === '}') p--; k++; } return k; }
  instructions(0, null);
  if (illis) return { lisible: false, raison: illis, commandes, affectations, methodes };
  return { lisible: true, commandes, affectations, methodes };
}
const nomVar = v => String(v).replace(/^\$\{?/, '').replace(/\}$/, '').replace(/^(script|global|local|private|using):/i, '').toLowerCase();

// ---------------------------------------------------------------- Valeurs
// Contexte : { env, cwd, home, plateforme } ; vars : Map nom → valeur (string) ou null (inconnue).
function P(plateforme) { return plateforme === 'win32' ? win32 : posix; }
function valeurVar(nom, ctx, vars) {
  const n = nom.toLowerCase();
  if (n.startsWith('env:')) { const k = Object.keys(ctx.env || {}).find(x => x.toLowerCase() === n.slice(4)); return k ? ctx.env[k] : null; }
  if (n === 'home') return ctx.home || null;
  if (n === 'pwd') return ctx.cwd || null;
  if (vars.has(n)) return vars.get(n);
  return null;
}
// Valeur d'un jeton « mot » (chaîne ou mot nu), variables développées ; null si inconnue.
function valeurMot(j, ctx, vars) {
  if (!j || j.t !== 'mot') return null;
  if (j.parts) { let r = ''; for (const p of j.parts) { const v = valeurMot({ t: 'mot', ...p }, ctx, vars); if (v == null) return null; r += v; } return r; }
  if (j.cite === "'") return j.v;
  if (j.sousCmd) return null;
  let t = j.v;
  if (j.cite === '"') t = t.replace(/`(.)/g, (_, c) => ({ n: '\n', t: '\t', 0: '', a: '', r: '\r' }[c] ?? c));
  if (!j.dyn) return t;
  // Seulement des variables simples ($x, ${x}, $env:X) suivies de texte : $x.Prop ou $x[0] = inconnu.
  let inconnu = false;
  const r = t.replace(/\$(?:\{([^}]+)\}|((?:env|script|global|local|private|using):)?([A-Za-z_]\w*|_|\?|\^|\$))(\.[A-Za-z_]|\[)?/g, (m, a, sc, b, suite) => {
    if (suite && j.cite !== '"') { inconnu = true; return ''; }
    const nom = a || ((sc && /^env:/i.test(sc) ? sc : '') + b);
    const v = valeurVar(nom, ctx, vars); if (v == null) { inconnu = true; return ''; } return v + (suite || '');
  });
  return inconnu ? null : r;
}
// Valeur d'un groupe ( … ) : Join-Path, [IO.Path]::Combine / GetTempPath, une chaîne seule. null sinon.
function valeurGroupe(toks, ctx, vars) {
  const L = lireJetons(toks);
  if (L.length === 1 && L[0].t === 'mot') {
    const m = /^\[(System\.)?IO\.Path\]::GetTempPath$/i.exec(L[0].v);
    if (m) return ctx.env?.TEMP || ctx.env?.TMP || null;
    if (!/^[\w-]+$/.test(L[0].v) || L[0].cite) return valeurMot(L[0], ctx, vars);
  }
  if (L.length >= 2 && L[0].t === 'mot' && /^\[(System\.)?IO\.Path\]::(Combine|GetTempPath)$/i.test(L[0].v) && L[1].t === 'groupe') {
    if (/GetTempPath$/i.test(L[0].v)) return ctx.env?.TEMP || ctx.env?.TMP || null;
    const parts = []; let cur = [];
    for (const x of L[1].groupe) { if (x.t === 'op' && x.v === ',') { parts.push(cur); cur = []; } else cur.push(x); }
    parts.push(cur);
    const vals = parts.map(p => valeurGroupe(p, ctx, vars)); if (vals.some(v => v == null)) return null;
    return P(ctx.plateforme).join(...vals);
  }
  if (L.length && L[0].t === 'mot' && /^join-path$/i.test(L[0].v)) return joinPath(L.slice(1), ctx, vars);
  if (L.length && L[0].t === 'mot' && /^(resolve-path|rvpa|convert-path|cvpa)$/i.test(L[0].v)) { const a = L.slice(1).filter(x => !(x.t === 'mot' && !x.cite && /^-/.test(x.v))); return a.length === 1 ? valeurArg(a[0], ctx, vars) : null; }
  if (L.length && L[0].t === 'mot' && /^(new-item|ni|mkdir|md)$/i.test(L[0].v)) { const c = argsChemin(L.slice(1), OPT_NEW_ITEM); return c.length === 1 ? valeurArg(c[0], ctx, vars) : null; }
  return null;
}
// Jetons d'un groupe → éléments (mots, groupes) sans les opérateurs de fin.
function lireJetons(toks) {
  const out = []; let k = 0;
  while (k < toks.length) {
    const a = toks[k];
    if (a.t === 'op' && (a.v === '(' || a.v === '$(' || a.v === '@(')) {
      let p = 1, e = k + 1; while (e < toks.length && p) { if (toks[e].t === 'op' && ['(', '$(', '@('].includes(toks[e].v)) p++; else if (toks[e].t === 'op' && toks[e].v === ')') p--; e++; }
      out.push({ t: 'groupe', groupe: toks.slice(k + 1, e - 1) }); k = e; continue;
    }
    if (a.t === 'op' && a.v === ',') { out.push({ t: 'virgule' }); k++; continue; }
    if (a.t === 'op' && (a.v === ';' || a.v === '|')) { out.push({ t: 'fin' }); k++; continue; }
    if (a.t === 'op') { k++; continue; }
    out.push(a); k++;
  }
  return out.some(x => x.t === 'fin') ? [{ t: 'inconnu' }] : out;
}
function valeurArg(a, ctx, vars) {
  if (!a) return null;
  if (a.t === 'groupe') return valeurGroupe(a.groupe, ctx, vars);
  if (a.t === 'mot') return valeurMot(a, ctx, vars);
  return null;
}
function joinPath(args, ctx, vars) {
  const pos = []; let parent = null, enfant = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.t === 'mot' && !a.cite && /^-/.test(a.v)) {
      const n = a.v.slice(1).replace(/:.*$/, '').toLowerCase();
      const v = args[k + 1]; k++;
      if ('path'.startsWith(n) && n) parent = v; else if ('childpath'.startsWith(n)) enfant.push(v); else if ('additionalchildpath'.startsWith(n)) enfant.push(v); else if (n === 'resolve') { k--; } else return null;
      continue;
    }
    if (a.t === 'virgule') return null;
    pos.push(a);
  }
  const morceaux = [parent ?? pos.shift(), ...enfant, ...pos].filter(x => x !== undefined);
  if (morceaux.length < 2) return morceaux.length === 1 ? valeurArg(morceaux[0], ctx, vars) : null;
  const vals = morceaux.map(x => valeurArg(x, ctx, vars)); if (vals.some(v => v == null)) return null;
  return P(ctx.plateforme).join(...vals);
}
// Arguments chemin d'une commande de type Remove-Item / New-Item : -Path, -LiteralPath, ou le premier positionnel.
// Rend une liste d'arguments (une liste séparée par des virgules donne plusieurs chemins), ou [{ t: 'inconnu' }].
function argsChemin(args, { valeurs = P_VALEUR, interrupteurs = P_SWITCH, chemins = P_CHEMIN, positionnel = 0 } = {}) {
  const nommes = [], pos = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.t === 'mot' && !a.cite && /^-[A-Za-z]/.test(a.v)) {
      const [n0, apres] = a.v.slice(1).split(/:(.*)/s); const n = n0.toLowerCase();
      const v = valeurs.filter(x => x.startsWith(n)), sw = interrupteurs.filter(x => x.startsWith(n));
      const exact = valeurs.includes(n) ? n : interrupteurs.includes(n) ? null : v.length === 1 && !sw.length ? v[0] : null;
      if (!exact && (sw.length || interrupteurs.includes(n))) { continue; }                  // interrupteur (-Recurse, -Force:$true)
      if (!exact) return [{ t: 'inconnu', raison: `paramètre inconnu ${a.v}` }];
      let valeur = apres !== undefined && apres !== '' ? { t: 'mot', v: apres, cite: null, dyn: /\$/.test(apres), vars: varsDe(apres) } : args[++k];
      const liste = [valeur];
      while (args[k + 1]?.t === 'virgule') { liste.push(args[k + 2]); k += 2; }
      if (chemins.has(exact)) nommes.push(...liste);
      continue;
    }
    if (a.t === 'virgule') { const d = pos[pos.length - 1]; if (d) { d.liste = d.liste || [d.a]; d.liste.push(args[++k]); } continue; }
    if (a.t === 'bloc') return [{ t: 'inconnu', raison: 'bloc de script en argument' }];
    pos.push({ a });
  }
  if (nommes.length) return nommes;
  const p = pos[positionnel]; if (!p) return [];
  return p.liste || [p.a];
}

// ---------------------------------------------------------------- Suppressions
// Rend { lisible, raison?, suppressions: [{ commande, chemin|null, raison? }], crees: [chemins créés par la commande] }.
// chemin null = cible que le garde ne peut pas calculer (il demande l'accord).
export function suppressionsPS(src, ctx = {}) {
  const c = { env: ctx.env || process.env, cwd: ctx.cwd || process.cwd(), home: ctx.home || '', plateforme: ctx.plateforme || process.platform };
  const L = lirePS(src);
  if (!L.lisible) return { lisible: false, raison: L.raison, suppressions: [], crees: [] };
  // Variables : valeur connue si chaque affectation donne la même valeur calculable ; sinon inconnue.
  const vars = new Map(); const vues = new Map();
  for (const a of L.affectations) {
    const v = a.valeur ? valeurGroupe(a.valeur, c, vars) : null;
    if (!vues.has(a.nom)) { vues.set(a.nom, v); vars.set(a.nom, v); }
    else if (vues.get(a.nom) !== v) { vues.set(a.nom, null); vars.set(a.nom, null); }
  }
  // Variables changées par d'autres moyens (Set-Variable, -OutVariable, [ref]) : inconnues.
  for (const cmd of L.commandes) {
    if (/^(set-variable|sv|new-variable|nv|clear-variable|clv|remove-variable|rv)$/.test(cmd.nom)) for (const a of cmd.args) if (a.t === 'mot') vars.set(String(a.v).replace(/^\$/, '').toLowerCase(), null);
    for (let k = 0; k < cmd.args.length; k++) { const a = cmd.args[k]; if (a.t === 'mot' && !a.cite && /^-(ov|outvariable|ev|errorvariable|pv|pipelinevariable|wv|warningvariable|iv|informationvariable)(:|$)/i.test(a.v)) { const n = a.v.includes(':') ? a.v.split(':')[1] : cmd.args[k + 1]?.v; if (n) vars.set(String(n).replace(/^[$+]/, '').toLowerCase(), null); } }
  }
  const P_ = P(c.plateforme);
  const abs = v => v == null ? null : P_.resolve(c.cwd, v);
  const deplace = L.commandes.some(x => /^(set-location|sl|cd|chdir|push-location|pushd|pop-location|popd)$/.test(x.nom));
  const chemin = (a) => {
    if (!a || a.t === 'inconnu') return null;
    let v = valeurArg(a, c, vars); if (v == null || v === '') return null;
    if (/^~([\\/]|$)/.test(v)) { if (!c.home) return null; v = c.home + v.slice(1); }  // PowerShell développe ~ (profil)
    if (/^[a-z]+:(?![\\/])/i.test(v) && !/^[a-z]:/i.test(v)) return null;   // HKLM:, Env:, Function: : pas un fichier
    if (deplace && !P_.isAbsolute(v)) return null;                          // cd plus tôt : base inconnue
    return abs(v);
  };
  const suppressions = [], crees = [];
  for (const cmd of L.commandes) {
    // Créations (pour reconnaître un dossier temporaire fait par la commande elle-même).
    if (/^(expand-archive)$/.test(cmd.nom)) for (const a of argsChemin(cmd.args, { valeurs: [...P_VALEUR, 'destinationpath'], chemins: new Set(['destinationpath']), positionnel: 1 })) { const p = chemin(a); if (p) crees.push(p); }
    if (/^(new-item|ni|mkdir|md)$/.test(cmd.nom)) for (const a of argsChemin(cmd.args, OPT_NEW_ITEM)) { const p = chemin(a); if (p) crees.push(p); }
    if (/^(copy-item|copy|cpi|cp)$/.test(cmd.nom)) for (const a of argsChemin(cmd.args, { valeurs: [...P_VALEUR, 'destination'], chemins: new Set(['destination']), positionnel: 1 })) { const p = chemin(a); if (p) crees.push(p); }
    if (/^(set-content|sc|out-file|add-content|ac)$/.test(cmd.nom)) for (const a of argsChemin(cmd.args, { valeurs: [...P_VALEUR, 'filepath', 'value', 'encoding'], chemins: new Set(['path', 'literalpath', 'filepath']) })) { const p = chemin(a); if (p) crees.push(p); }
    // Suppressions.
    if (SUPPR_PS.has(cmd.nom)) {
      let cibles = argsChemin(cmd.args);
      if (!cibles.length && cmd.pos > 0) {
        // Entrée par le tube (Get-ChildItem X | Remove-Item) : la cible est sous le chemin du premier élément.
        const tete = L.commandes.find(x => x.tube === cmd.tube && x.pos === 0);
        cibles = tete && /^(get-childitem|gci|ls|dir|get-item|gi)$/.test(tete.nom) ? argsChemin(tete.args, { valeurs: [...P_VALEUR, 'depth', 'attributes'], interrupteurs: [...P_SWITCH, 'file', 'directory', 'hidden', 'name', 'readonly', 'system', 'followsymlink'] }) : [{ t: 'inconnu' }];
        if (!cibles.length) cibles = [{ t: 'mot', v: '.', cite: "'" }];
      }
      if (!cibles.length) suppressions.push({ commande: cmd.nomBrut, chemin: null, raison: 'sans chemin' });
      for (const a of cibles) suppressions.push({ commande: cmd.nomBrut, chemin: chemin(a), raison: a?.raison });
      continue;
    }
    // git clean / reset --hard, robocopy /MIR, programme relais (cmd /c del …) : cible inconnue.
    const textes = cmd.args.map(a => a.t === 'mot' ? a.v : '').join(' ');
    if (cmd.nom === 'git' && /\b(clean|reset\s+.*--hard|rm)\b/.test(textes)) suppressions.push({ commande: 'git', chemin: null, raison: 'git qui supprime' });
    else if (/^robocopy$/.test(cmd.nom) && /\/(MIR|PURGE)\b/i.test(textes)) suppressions.push({ commande: 'robocopy', chemin: null, raison: 'robocopy /MIR' });
    else if (RELAIS.test(cmd.nom) && (TEXTE_SUPPR.test(textes) || cmd.args.some(a => a.t === 'bloc' || a.t === 'groupe'))) {
      if (/^(invoke-expression|iex|start-process|saps|start|invoke-command|icm|start-job|sajb|start-threadjob)$/.test(cmd.nom) || TEXTE_SUPPR.test(textes)) suppressions.push({ commande: cmd.nomBrut, chemin: null, raison: 'commande passée à un autre programme' });
    }
  }
  for (const m of L.methodes) {
    // [IO.File]::Delete('x'), [IO.Directory]::Delete($d, $true), $f.Delete() …
    if (/(::|\.)(Delete|DeleteDirectory|DeleteFile|Remove|Truncate|Empty)$/i.test(m.nom) && /^\[(System\.)?IO\.(File|Directory)\]$/i.test(m.cible)) {
      const premier = []; for (const x of m.args) { if (x.t === 'op' && x.v === ',') break; premier.push(x); }
      suppressions.push({ commande: m.nom, chemin: abs(valeurGroupe(premier, c, vars)) });
    } else if (/\.(Delete|Remove|Empty|Truncate)$/i.test(m.nom)) {
      const v = /^\$[\w:]+$/.test(m.cible) ? null : null; // $obj.Delete() : objet inconnu
      suppressions.push({ commande: m.nom, chemin: v, raison: 'méthode .Delete() sur un objet' });
    }
  }
  return { lisible: true, suppressions, crees };
}

// Le chemin est-il un sous-dossier (ou fichier) STRICT du dossier temporaire du système, créé par la même commande ?
export function tempCreeParLaCommande(p, crees, ctx = {}) {
  const plateforme = ctx.plateforme || process.platform, P_ = P(plateforme), env = ctx.env || process.env;
  const norm = x => { const r = P_.resolve(x); return plateforme === 'win32' ? r.toLowerCase() : r; };
  const temps = [env.TEMP, env.TMP, plateforme === 'win32' ? null : '/tmp'].filter(Boolean).map(norm);
  const n = norm(p);
  const sous = (a, b) => { const r = P_.relative(b, a); return r !== '' && !r.startsWith('..') && !P_.isAbsolute(r); };
  if (!temps.some(t => sous(n, t))) return false;
  if (/[*?[]/.test(p)) { const base = n.split(/[\\/]/).slice(0, -1).join(plateforme === 'win32' ? '\\' : '/'); return crees.map(norm).some(c => (base === c || sous(base, c)) && temps.some(t => sous(c, t))); }
  return crees.map(norm).some(c => (n === c || sous(n, c)) && temps.some(t => sous(c, t)));
}
export function sousTemp(p, ctx = {}) {
  const plateforme = ctx.plateforme || process.platform, P_ = P(plateforme), env = ctx.env || process.env;
  const norm = x => { const r = P_.resolve(x); return plateforme === 'win32' ? r.toLowerCase() : r; };
  const n = norm(p);
  return [env.TEMP, env.TMP].filter(Boolean).map(norm).some(t => { const r = P_.relative(t, n); return r !== '' && !r.startsWith('..') && !P_.isAbsolute(r); });
}
