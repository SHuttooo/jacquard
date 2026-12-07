// Périmètre strict (#16, l’utilisateur, 30/11) : un agent ne modifie que ce qui est demandé. Cas réel : un fil « dictée :
// ajouter AI slop au vocabulaire » a aussi retiré « chantier » et « noyau » de la liste. Le vérificateur (server/preuve.mjs,
// livraison des chantiers, lots du Pilote Évolution) compare le diff du tour ou du chantier avec la demande :
//
//   - fichiers de données et listes (yaml, json, txt, csv, md…) : les lignes RETIRÉES qui ne réapparaissent pas ailleurs
//     (simple déplacement) et qui ne sont pas une modification de la même clé ;
//   - fichiers supprimés.
//
// Un retrait est « hors périmètre » quand la demande ne parle ni de retirer, ni de modifier, ni de l'élément lui-même.
// Les cas douteux (la demande parle de retirer ou de modifier autre chose) ne sont pas tranchés ici : ils sont listés dans
// les preuves et le petit modèle juge (consigne de server/preuve.mjs). Pur, sauf diffDepuis (lecture git).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lireDiff } from './modifs-fil.mjs';

// Fichiers tenus par Jacquard lui-même (fiche, journal, mémoire) ou générés : jamais jugés ici.
const IGNORES = /(^|[\\/])(CONTEXTE\.md|journal\.md|memoire\.md|INDEX\.md|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i;
export const FICHIER_DONNEES = /\.(ya?ml|json|jsonl|txt|csv|tsv|md|ini|toml|conf|cfg|list|lst|env\.exemple)$/i;
const sansAccents = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
export const normaliser = s => sansAccents(s).toLowerCase().replace(/[`"'«»“”’]/g, '').replace(/\s+/g, ' ').trim();

// Verbes qui autorisent des retraits LARGES (ménage, réécriture) : rien n'est tranché d'office, le modèle juge.
const RE_LARGE = /\b(redig|ameliore|retravaill|revoi|reprend|nettoi|nettoy|dedoublon|doublons?|purg|vide[rz]?\b|elagu|reorganis|refon|reecri|refai|refais|remplace (tout|la liste|le fichier|toute)|simplifi|redui|raccourci|allege|menage|trie[rz]?\b|range[rz]?\b|reecris|reformat|migr)/;
// Verbes qui autorisent des retraits CIBLÉS (ce qui est nommé dans la demande, ou ce que le modèle juge visé).
const RE_CIBLE = /\b(retir|supprim|enlev|effac|ote[rz]?\b|oter|remplac|renomm|corrig|modifi|change|chang|mets? a jour|mise a jour|mettre a jour|maj\b|remet|deplac|fusionn|annul|revert|restaur|reviens|deprecie|abandonn)/;

/** Élément porté par une ligne retirée ou ajoutée : { texte, cle, valeur, entree } ou null (ligne vide, commentaire, ponctuation). */
export function elementDeLigne(ligne) {
  let t = String(ligne ?? '').trim();
  if (!t || /^(#|\/\/|<!--|;)/.test(t) || /^[\s[\]{}(),;:.\-=*_`~|>]*$/.test(t)) return null;
  const entree = /^([-*+]|\d+[.)])\s+/.test(t);
  t = t.replace(/^([-*+]|\d+[.)])\s+/, '').replace(/,\s*$/, '').trim();
  const m = /^["']?([\p{L}\p{N}_.\- ]{1,60}?)["']?\s*[:=]\s*(.*)$/u.exec(t);
  const cle = m ? normaliser(m[1]) : null;
  const valeur = (m ? m[2] : t).replace(/^["'](.*)["']$/, '$1').replace(/[,;]\s*$/, '').trim();
  if (!valeur && !cle) return null;
  return { texte: t, cle, valeur: valeur || cle, entree };
}

/** Changements d'un diff unifié git : [{ fichier, supprime, cree, retraits: [ligne], ajouts: [ligne] }]. */
export function changementsDeDiff(texteDiff) {
  return lireDiff(texteDiff).map(f => {
    const retraits = [], ajouts = [];
    for (const b of f.blocs) for (const l of b.lignes) { if (l.t === '-') retraits.push(l.l); else if (l.t === '+') ajouts.push(l.l); }
    return { fichier: f.rel, supprime: !!f.supprime, cree: !!f.cree, retraits, ajouts };
  });
}

/** Changements faits par les outils d'édition d'un tour (Edit, MultiEdit, modifier_fichier) : utiles hors dépôt git. */
export function changementsDOutils(outils = []) {
  const out = [];
  for (const t of outils) {
    const nom = String(t?.name || '').replace(/^mcp__[^_]+__/, '');
    const i = t?.input || {};
    const fichier = String(i.file_path || i.chemin || i.path || '');
    if (!fichier) continue;
    const paires = nom === 'MultiEdit' && Array.isArray(i.edits) ? i.edits : /^(Edit|modifier_fichier|str_replace|replace)$/.test(nom) ? [i] : [];
    for (const e of paires) {
      const avant = String(e.old_string ?? e.ancien ?? e.old ?? ''), apres = String(e.new_string ?? e.nouveau ?? e.new ?? '');
      if (!avant) continue;
      out.push({ fichier, supprime: false, cree: false, retraits: avant.split('\n'), ajouts: apres.split('\n') });
    }
  }
  return out;
}

// Mots significatifs de la demande (3 lettres au moins).
const VIDES = new Set('les des une dans pour avec sans sur par aux est sont pas que qui quoi mais ton tes mon mes son ses leur cette ces cet aussi tout tous faire fait fais ajoute ajouter liste fichier'.split(' '));
const motsDe = s => new Set(normaliser(s).split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3 && !VIDES.has(w)));
/** L'élément est-il nommé dans la demande ? (texte entier, ou un de ses mots significatifs). */
export function cite(element, demande) {
  const d = normaliser(demande), v = normaliser(element.valeur || element.texte);
  if (!v) return true;
  if (d.includes(v)) return true;
  const md = motsDe(demande);
  return [...motsDe(element.valeur || element.texte)].some(w => md.has(w));
}
// Deux valeurs proches (faute corrigée, casse, ponctuation) : modification, pas retrait.
function proche(a, b) {
  a = normaliser(a); b = normaliser(b);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  if (Math.abs(a.length - b.length) > 3) return false;
  const n = a.length, m = b.length, d = Array.from({ length: n + 1 }, (_, i) => [i, ...Array(m).fill(0)]);
  for (let j = 1; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[n][m] <= Math.max(1, Math.floor(Math.max(n, m) / 5));
}

/** Retraits nets d'un fichier de données (ni déplacés, ni modification de la même clé, ni retouche proche). */
export function retraitsNets(ch) {
  const prose = /\.(md|markdown)$/i.test(ch.fichier || '');
  const garde = e => e && (!prose || (e.entree && e.texte.length <= 120)) && (prose || e.entree || e.cle || e.texte.length <= 80);
  const ret = ch.retraits.map(elementDeLigne).filter(garde), aj = ch.ajouts.map(elementDeLigne).filter(Boolean);
  const ajoutes = new Map(); for (const e of aj) ajoutes.set(normaliser(e.texte), (ajoutes.get(normaliser(e.texte)) || 0) + 1);
  // Déplacements : la même ligne réapparaît ailleurs.
  let reste = ret.filter(e => { const k = normaliser(e.texte), n = ajoutes.get(k) || 0; if (n) { ajoutes.set(k, n - 1); return false; } return true; });
  // Listes : seules les entrées comptent (les lignes de détail d'une entrée suivent son sort).
  if (reste.some(e => e.entree)) reste = reste.filter(e => e.entree);
  const ajRest = aj.filter(e => { const k = normaliser(e.texte), n = ajoutes.get(k) || 0; if (n) { ajoutes.set(k, n - 1); return true; } return false; });
  const nets = [];
  // Par clé : autant d'ajouts que de retraits pour une clé = modifications ; au-delà, retraits.
  const parCle = new Map();
  for (const e of reste) { const k = e.cle || ''; if (!parCle.has(k)) parCle.set(k, []); parCle.get(k).push(e); }
  for (const [k, l] of parCle) {
    if (k) {
      const nAj = ajRest.filter(a => a.cle === k).length;
      if (nAj >= l.length) continue;
      // Retraits en trop : ceux dont aucune valeur ajoutée n'est proche.
      for (const e of l) if (!ajRest.some(a => a.cle === k && proche(a.valeur, e.valeur))) nets.push(e);
    } else {
      const libres = ajRest.filter(a => !a.cle);
      for (const e of l) if (!libres.some(a => proche(a.valeur, e.valeur))) nets.push(e);
    }
  }
  return nets;
}

/**
 * Analyse du périmètre. changements : [{ fichier, supprime, retraits, ajouts }] (diff du tour ou du chantier, éditions).
 * → { hors: [{ fichier, elements: [texte], raison }], douteux: [...], fichiers: [chemin], texte, mode }.
 * hors = à refuser d'office ; douteux = à juger (la demande parle de retirer ou modifier, mais pas de ces éléments).
 */
export function analyserPerimetre({ demande = '', changements = [] } = {}) {
  const d = normaliser(demande);
  const mode = RE_LARGE.test(d) ? 'large' : RE_CIBLE.test(d) ? 'cible' : 'ajout';
  const parFichier = new Map();
  for (const c of changements) {
    if (!c?.fichier) continue;
    const x = parFichier.get(c.fichier) || { fichier: c.fichier, supprime: false, retraits: [], ajouts: [] };
    x.supprime = x.supprime || !!c.supprime; x.retraits.push(...(c.retraits || [])); x.ajouts.push(...(c.ajouts || []));
    parFichier.set(c.fichier, x);
  }
  const hors = [], douteux = [];
  for (const c of parFichier.values()) {
    const nom = c.fichier.split(/[\\/]/).pop();
    if (c.supprime) {
      const vise = d.includes(normaliser(nom)) || d.includes(normaliser(nom.replace(/\.[^.]+$/, '')));
      if (!vise && mode !== 'large') (mode === 'ajout' ? hors : douteux).push({ fichier: c.fichier, elements: [], raison: 'fichier supprimé' });
      continue;
    }
    if (!FICHIER_DONNEES.test(c.fichier) || IGNORES.test(c.fichier)) continue;
    const nets = retraitsNets(c).filter(e => !cite(e, demande));
    if (!nets.length) continue;
    const el = [...new Set(nets.map(e => e.cle && e.valeur !== e.cle ? `${e.cle}: ${e.valeur}` : e.valeur))].slice(0, 15);
    if (mode === 'large') continue;
    (mode === 'ajout' ? hors : douteux).push({ fichier: c.fichier, elements: el, raison: 'élément(s) retiré(s) sans que la demande le dise' });
  }
  const fichiers = [...parFichier.keys()];
  const fmt = l => l.map(h => `${h.fichier} : ${h.elements.length ? `retiré ${h.elements.map(e => `« ${String(e).slice(0, 60)} »`).join(', ')}` : h.raison}`).join(' ; ');
  const lignes = [];
  if (fichiers.length) lignes.push(`Fichiers changés : ${fichiers.slice(0, 20).join(', ')}${fichiers.length > 20 ? ` (+${fichiers.length - 20})` : ''}`);
  if (hors.length) lignes.push(`HORS PÉRIMÈTRE (constaté par Jacquard, la demande n'en parle pas) : ${fmt(hors)}`);
  if (douteux.length) lignes.push(`Retraits à justifier (la demande ne nomme pas ces éléments) : ${fmt(douteux)}`);
  return { hors, douteux, fichiers, mode, texte: lignes.length ? `## Périmètre (demande comparée au diff)\n${lignes.join('\n')}` : '', resume: hors.length ? fmt(hors) : '' };
}

const gitLu = (dir, args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, maxBuffer: 20 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '0', GIT_GLOB_PATHSPECS: '0', GIT_NOGLOB_PATHSPECS: '0', GIT_ICASE_PATHSPECS: '0' } });
const lignesDe = t => String(t || '').split('\n').map(x => x.trim()).filter(Boolean);

/** Identifiant de commit complet (SHA-1 ou SHA-256) qui existe dans le dépôt ; jamais une option ni un nom. */
export function commitExiste(dir, oid) {
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(String(oid || ''))) return false;
  try { gitLu(dir, ['cat-file', '-e', `${oid}^{commit}`]); return true; } catch { return false; }
}
const ancetre = (dir, a, b) => { try { gitLu(dir, ['merge-base', '--is-ancestor', a, b]); return true; } catch { return false; } };
// Chemin → « mode objet » de tout l'arbre d'un commit (absent = pas dans la carte).
const arbreDe = (dir, c) => {
  const m = new Map();
  for (const l of String(gitLu(dir, ['ls-tree', '-r', '-z', '--full-tree', c])).split('\0')) {
    const i = l.indexOf('\t'); if (i > 0) { const [mode, , oid] = l.slice(0, i).split(' '); m.set(l.slice(i + 1), mode + ' ' + oid); }
  }
  return m;
};
const zLignes = t => String(t || '').split('\0').filter(Boolean);

/**
 * Fichiers apportés TELS QUELS par une fusion de next pendant le tour (03/12, noté par Évolution : le chantier fusionne
 * next, et CHANGELOG.md, les notes de version… venus de next étaient jugés « hors périmètre »).
 * Règle sûre (relectures du coordinateur et de Codex, 03/12) : un fichier n'est écarté du contrôle que sur preuve positive,
 * les QUATRE conditions réunies :
 *   1. son contenu final (HEAD) est exactement celui de next au début du tour (nextAvant), absence comprise ;
 *   2. le chantier n'y avait pas touché avant le tour (même contenu dans headAvant et dans la base commune avec next) ;
 *   3. aucun commit du fil (depuis..HEAD, hors commits déjà dans nextAvant) ne le touche, fusions comprises ;
 *   4. aucune modification non commitée.
 * Le diff contrôlé reste celui depuis headAvant, moins ces fichiers : il ne peut que rétrécir, jamais montrer moins pour un
 * autre fichier. Sans nextAvant valide, sans next dans l'historique de HEAD, base commune multiple ou absente, ou au
 * moindre doute : [] (rien n'est écarté). Lecture git seule.
 */
export function fichiersDesFusions(dir, depuis, nextAvant = null) {
  if (!dir || !existsSync(dir) || !commitExiste(dir, depuis) || !commitExiste(dir, nextAvant)) return [];
  try {
    if (ancetre(dir, nextAvant, depuis) || !ancetre(dir, nextAvant, 'HEAD')) return [];
    const bases = lignesDe(gitLu(dir, ['merge-base', '--all', depuis, nextAvant]));
    if (bases.length !== 1) return [];
    // Fusion du tour retouchée à la main (stratégie ours, résolution, suppression dans le commit de fusion…) : rien n'est
    // écarté (3e relecture Codex, 03/12). Chaque fusion doit avoir l'arbre exact de la fusion automatique de ses parents.
    for (const l of lignesDe(gitLu(dir, ['rev-list', '--merges', '--parents', `${depuis}..HEAD`, '--not', nextAvant]))) {
      const [m, ...parents] = l.split(' ');
      if (parents.length !== 2) return [];
      const auto = lignesDe(gitLu(dir, ['merge-tree', '--write-tree', '--no-messages', parents[0], parents[1]]))[0];
      if (!auto || auto !== lignesDe(gitLu(dir, ['rev-parse', `${m}^{tree}`]))[0]) return [];
    }
    const changes = zLignes(gitLu(dir, ['diff', '--no-relative', '--name-only', '-z', '--no-renames', depuis, 'HEAD']));
    if (!changes.length) return [];
    const touches = new Set([
      ...zLignes(gitLu(dir, ['log', '--no-show-signature', '--format=', '--name-only', '-z', '--no-renames', '--cc', `${depuis}..HEAD`, '--not', nextAvant])),
      ...zLignes(gitLu(dir, ['diff', '--no-relative', '--name-only', '-z', '--no-renames', 'HEAD'])),
    ]);
    const [tHead, tNext, tAvant, tBase] = ['HEAD', nextAvant, depuis, bases[0]].map(c => arbreDe(dir, c));
    const toutChange = zLignes(gitLu(dir, ['diff', '--no-relative', '--name-only', '-z', '--no-renames', depuis]));
    return changes.filter(x => !touches.has(x)
      && tHead.get(x) === tNext.get(x)
      && tAvant.get(x) === tBase.get(x)
      && !toutChange.some(c => c.startsWith(x + '/'))).sort();
  } catch { return []; }
}

/**
 * Diff (texte) du dépôt entier depuis un commit jusqu'à l'arbre de travail, sans les fichiers venus tels quels de next ;
 * '' si impossible. S'y ajoutent les diffs, commit par commit, des fichiers qu'un commit du tour touche mais que le diff
 * net ne montre plus (relecture Codex, 03/12 : fichier venu de next puis supprimé par le fil, commit puis annulation…).
 */
export function diffDepuis(dir, depuis, nextAvant = null) {
  if (!dir || !existsSync(dir) || !commitExiste(dir, depuis)) return '';
  let venus = fichiersDesFusions(dir, depuis, nextAvant);
  if (venus.reduce((n, x) => n + x.length + 24, 0) > 6000) venus = []; // limite de ligne de commande : on garde tout
  const sauf = venus.length ? ['--', ':(top)', ...venus.map(x => `:(top,exclude,literal)${x}`)] : [];
  let net = '';
  try { net = gitLu(dir, ['diff', '--no-relative', '--no-color', '--no-ext-diff', '-M', depuis, ...sauf]); }
  catch {
    if (!sauf.length) return '';
    try { net = gitLu(dir, ['diff', '--no-relative', '--no-color', '--no-ext-diff', '-M', depuis]); } catch { return ''; }
  }
  try {
    const horsNext = commitExiste(dir, nextAvant) ? ['--not', nextAvant] : [];
    const vus = new Set([
      ...zLignes(gitLu(dir, ['diff', '--no-relative', '--name-only', '-z', '--no-renames', depuis])),
    ]);
    const caches = zLignes(gitLu(dir, ['log', '--no-show-signature', '--format=', '--name-only', '-z', '--no-renames', '--cc', `${depuis}..HEAD`, ...horsNext]))
      .filter((x, i, t) => !vus.has(x) && t.indexOf(x) === i);
    if (!caches.length) return net;
    const parCommit = gitLu(dir, ['log', '--no-show-signature', '--format=', '-p', '--cc', '--no-relative', '--no-color', '--no-ext-diff', '--no-renames', `${depuis}..HEAD`, ...horsNext,
      '--', ...caches.map(x => `:(top,literal)${x}`)]);
    return net + (net && !net.endsWith('\n') ? '\n' : '') + parCommit;
  } catch { return net; }
}

/** Changements d'un tour : diff git depuis le HEAD d'avant le tour, plus les éditions hors dépôt. Dédoublonné par fichier. */
export function changementsDuTour({ dir = null, headAvant = null, nextAvant = null, outils = [] } = {}) {
  const git = headAvant ? changementsDeDiff(diffDepuis(dir, headAvant, nextAvant)) : [];
  const vus = new Set(git.map(c => c.fichier.split(/[\\/]/).pop() + '|' + c.fichier));
  const dansGit = f => git.some(c => String(f).replace(/\\/g, '/').endsWith('/' + c.fichier) || f === c.fichier);
  return [...git, ...changementsDOutils(outils).filter(c => !dansGit(c.fichier) && !vus.has(c.fichier))];
}

export const ligneHorsPerimetre = p => `> ⚠ Hors périmètre (Jacquard a comparé la demande et le diff) : ${p.resume}`;
export const MARQUEUR_PERIMETRE = '(Périmètre';
export function consigneHorsPerimetre(p) {
  return `${MARQUEUR_PERIMETRE} : Jacquard a comparé ta dernière modification avec la demande. Hors de ce qui était demandé : ${p.resume}. Remets ces éléments exactement comme avant (sans rien toucher d'autre) ; si la demande les visait vraiment, dis-le en une ligne en citant le passage de la demande. Puis un bilan court. C'est la seule relance automatique pour le périmètre.)`;
}
