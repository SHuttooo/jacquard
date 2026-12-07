// Veille et banc face aux autres harnais (#127, 01/12) : routine du lundi (config/routines.yaml, type veille_harnais),
// SANS agent ni modèle (zéro token). Elle lit les nouveautés de :
//   - Claude Code, Codex, Antigravity : le dernier rapport de la routine « veille-anthropic » (projet Veille, lundi 09:00)
//     et, si le réseau est permis, deux pages publiques en GET (liste fermée d'adresses ci-dessous) ;
//   - les harnais open source clonés sur le NAS (Projets/harnais-opensource), en LECTURE : commit en tête et journal des
//     changements (CHANGELOG…) ; rien n'est tiré (pas de git fetch), compilé, installé ni exécuté.
// Elle compare à ce qu'elle a déjà vu (data/veille-harnais/etat.json), classe les nouveautés par thème utile à Jacquard, et
// propose AU PLUS 3 idées concrètes à Jacquard Évolution sous forme de fiches (boîte Retours, source « veille », gravité
// « idée ») : aucune ligne dans un fil, aucun agent réveillé, rien d'installé. Rapport : data/veille-harnais/AAAA-MM-JJ.md.
// Contenu lu = données : il n'est jamais exécuté ni suivi comme une consigne ; les secrets éventuels sont masqués par la
// boîte (masquerSecrets) avant écriture des fiches.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const ADRESSES = {
  'Claude Code': 'https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md',
  'Codex': 'https://api.github.com/repos/openai/codex/releases?per_page=3',
};
export const HOTES = new Set(['raw.githubusercontent.com', 'api.github.com']);
const JOURNAUX = ['CHANGELOG.md', 'CHANGELOG', 'CHANGES.md', 'RELEASE_NOTES.md', 'RELEASES.md', 'NEWS.md', 'HISTORY.md', 'docs/CHANGELOG.md', 'docs/changelog.md'];
const empreinte = s => createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
const uneLigne = (s, n = 300) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// Thèmes utiles à Jacquard : mots repérés → fichiers concernés et idée de départ. L'ordre départage les égalités.
export const THEMES = [
  { id: 'hooks', nom: 'Crochets d’outils', mots: /\bhooks?\b|pre-?tool|post-?tool/i, cible: 'server/runner.mjs (crochets), garde (noyau : proposition seulement)', idee: 'Voir si ce point d’accroche couvre un cas que le garde ou les crochets du runner ne voient pas encore.' },
  { id: 'skills', nom: 'Skills', mots: /\bskills?\b|slash command|custom command/i, cible: 'server/competences.mjs, server/skills-vivants.mjs', idee: 'Comparer au format des skills de Jacquard (en-tête, chargement à la demande, classement) et reprendre ce qui manque.' },
  { id: 'sous-agents', nom: 'Sous-agents', mots: /sub-?agents?|\bagents? teams?\b|delegat|parallel agents?/i, cible: 'server/orchestration.mjs, server/delegation.mjs', idee: 'Comparer à la délégation de Jacquard (lancer_fil, rôles) : découpage, retour du compte rendu, coût.' },
  { id: 'mcp', nom: 'MCP', mots: /\bmcp\b|model context protocol/i, cible: 'server/mcp.mjs, server/mcp-*.mjs', idee: 'Vérifier si Jacquard profite de cette évolution MCP (outils, ressources, autorisations) sans élargir les droits.' },
  { id: 'bac', nom: 'Bac à sable', mots: /sandbox|seatbelt|landlock|bubblewrap|seccomp|container/i, cible: 'server/bac-a-sable.mjs', idee: 'Comparer l’isolation proposée à celle du bac de Jacquard (réseau, fichiers, durée).' },
  { id: 'contexte', nom: 'Contexte et mémoire', mots: /compact|context window|\bcontext\b|memory|summariz/i, cible: 'server/fil-contexte.mjs, server/memoire-sens.mjs', idee: 'Comparer la gestion du contexte (compaction, mémoire) à celle des fils de Jacquard : tokens économisés, pertes d’info.' },
  { id: 'reprise', nom: 'Reprise et points de retour', mots: /checkpoint|rewind|resume|restore|undo/i, cible: 'server/reprise-redemarrage.mjs, server/tours.mjs', idee: 'Voir si ce mécanisme de reprise ou de retour arrière manque à Jacquard après un redémarrage ou une erreur.' },
  { id: 'permissions', nom: 'Permissions', mots: /permission|approv|allow-?list|deny|trust/i, cible: 'config/regles.yaml et garde (noyau : proposition seulement)', idee: 'Comparer au modèle d’accords de Jacquard ; une idée de règle ne s’applique qu’avec l’accord de l’utilisateur (noyau).' },
  { id: 'plan', nom: 'Plan et tâches', mots: /plan mode|\btodos?\b|task list|planning/i, cible: 'server/plan-fil.mjs', idee: 'Comparer au plan du fil (étapes épinglées) : affichage, mise à jour, reprise.' },
  { id: 'couts', nom: 'Coûts et quotas', mots: /\btokens?\b|\bcost\b|usage|quota|rate limit|cache/i, cible: 'server/couts.mjs, server/quota.mjs, server/part-quota.mjs', idee: 'Voir si cette mesure de consommation ou ce cache réduirait le quota utilisé par Jacquard.' },
  { id: 'modeles', nom: 'Modèles', mots: /\bmodels?\b|opus|sonnet|haiku|gpt-?\d|gemini|qwen|reasoning|effort/i, cible: 'config/fournisseurs.yaml, server/executeurs.mjs, server/difficulte.mjs', idee: 'Mettre à jour le choix Auto des modèles si ce nouveau modèle ou réglage change le rapport qualité / quota.' },
  { id: 'interface', nom: 'Interface', mots: /\btui\b|\bui\b|statusline|status line|notification|keybind|theme|vim/i, cible: 'web/', idee: 'Reprendre ce confort d’interface s’il manque à Jacquard (sobre, sans nouvelle dépendance).' },
  { id: 'git', nom: 'Git et chantiers', mots: /worktree|\bgit\b|\bcommits?\b|branch|pull request|\bpr\b/i, cible: 'server/chantiers.mjs', idee: 'Comparer aux chantiers git de Jacquard (un worktree par fil) : isolation, fusion, nettoyage.' },
  { id: 'tests', nom: 'Tests et évaluations', mots: /\bevals?\b|benchmark|\btests?\b|swe-?bench/i, cible: 'scripts/test-*.mjs, banc réel', idee: 'Ajouter ce cas au banc de Jacquard s’il mesure quelque chose que le banc ne mesure pas.' },
];

/** Thème d'une nouveauté (premier thème dont les mots apparaissent), ou null. Pur. */
export const themeDe = texte => THEMES.find(t => t.mots.test(texte)) || null;

/** Lignes de liste (« - », « * », « 1. ») d'un journal des changements, dans l'ordre. Pur. */
export function lignesDeListe(texte, max = 200) {
  return String(texte || '').replace(/\r\n/g, '\n').split('\n').map(l => l.trim())
    .filter(l => /^([-*+]|\d+\.)\s+\S/.test(l)).map(l => uneLigne(l.replace(/^([-*+]|\d+\.)\s+/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[`*_]/g, ''), 300))
    .filter(l => l.length >= 15).slice(0, max);
}

/** Commit en tête d'un clone (lecture de .git, sans lancer git). Pur hormis la lecture. */
export function commitEnTete(dir) {
  try {
    const h = readFileSync(join(dir, '.git', 'HEAD'), 'utf8').trim();
    const m = /^ref:\s*(\S+)$/.exec(h);
    if (!m) return /^[0-9a-f]{40}$/.test(h) ? h : null;
    const f = join(dir, '.git', ...m[1].split('/'));
    if (existsSync(f)) return readFileSync(f, 'utf8').trim();
    const pk = join(dir, '.git', 'packed-refs');
    if (existsSync(pk)) { const l = readFileSync(pk, 'utf8').split('\n').find(x => x.endsWith(` ${m[1]}`)); if (l) return l.split(' ')[0]; }
  } catch {}
  return null;
}

/** Harnais clonés : commit en tête et lignes de journal des changements. → [{ source, commit, lignes, journal }] */
export function lireClones(racine) {
  if (!racine || !existsSync(racine)) return [];
  const out = [];
  for (const x of readdirSync(racine, { withFileTypes: true })) {
    if (!x.isDirectory() || x.name.startsWith('.')) continue;
    const d = join(racine, x.name);
    if (!existsSync(join(d, '.git'))) continue;
    const j = JOURNAUX.find(f => existsSync(join(d, f)));
    let lignes = [];
    if (j) { try { const st = statSync(join(d, j)); if (st.size < 8e6) lignes = lignesDeListe(readFileSync(join(d, j), 'utf8').slice(0, 40000), 120); } catch {} }
    out.push({ source: x.name, commit: commitEnTete(d), journal: j || null, lignes });
  }
  return out;
}

/** Dernier rapport de la veille Anthropic (projet Veille) de moins de `jours` jours, découpé par outil. */
export function lireRapportVeille(dossier, { maintenant = Date.now(), jours = 8 } = {}) {
  if (!dossier) return null;
  const cands = [dossier, join(dossier, 'veille')].filter(d => existsSync(d)).flatMap(d => readdirSync(d).filter(f => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(f)).map(f => join(d, f)));
  const f = cands.map(p => ({ p, t: statSync(p).mtimeMs })).filter(x => maintenant - x.t < jours * 86400e3).sort((a, b) => b.t - a.t)[0];
  if (!f) return null;
  const texte = readFileSync(f.p, 'utf8').slice(0, 60000);
  const parSource = {};
  let cur = 'Veille';
  for (const l of texte.replace(/\r\n/g, '\n').split('\n')) {
    const t = /^#{1,4}\s+(.*)$/.exec(l.trim());
    if (t) { cur = /claude code/i.test(t[1]) ? 'Claude Code' : /codex/i.test(t[1]) ? 'Codex' : /antigravity|gemini/i.test(t[1]) ? 'Antigravity' : cur; continue; }
    const [x] = lignesDeListe(l, 1);
    if (x) (parSource[cur] ||= []).push(x);
  }
  return { fichier: f.p, parSource };
}

/** Pages publiques (liste fermée) → { 'Claude Code': [lignes], Codex: [lignes] }. fetch injecté (tests). */
export async function lireDistant(fetchFn, { delai = 15000 } = {}) {
  const out = {};
  for (const [source, url] of Object.entries(ADRESSES)) {
    if (!HOTES.has(new URL(url).hostname)) continue;
    try {
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), delai);
      const r = await fetchFn(url, { headers: { 'user-agent': 'jacquard-veille', accept: url.includes('api.github') ? 'application/vnd.github+json' : 'text/plain' }, signal: ctl.signal });
      clearTimeout(t);
      if (!r.ok) continue;
      if (url.includes('api.github')) { const l = await r.json(); out[source] = (Array.isArray(l) ? l : []).flatMap(x => lignesDeListe(String(x.body || '').slice(0, 20000), 60)).slice(0, 120); }
      else out[source] = lignesDeListe((await r.text()).slice(0, 40000), 120);
    } catch {}
  }
  return out;
}

/** Nouveautés = lignes jamais vues (empreinte par source), avec leur thème. Pur. → [{ source, texte, theme, cle }] */
export function nouveautes(parSource, vus = {}) {
  const out = [];
  for (const [source, lignes] of Object.entries(parSource)) {
    const deja = new Set(vus[source] || []);
    const premier = !vus[source];
    // Premier passage pour cette source : seulement le haut du journal (les dernières versions), pas tout l'historique.
    for (const texte of (premier ? lignes.slice(0, 25) : lignes)) {
      const cle = empreinte(`${source}|${texte}`);
      if (deja.has(cle)) continue;
      out.push({ source, texte, theme: themeDe(texte), cle });
    }
  }
  return out;
}

/** Au plus `n` idées : thèmes différents, sources variées, déjà proposées écartées. Pur. */
export function choisirIdees(items, { n = 3, proposees = [] } = {}) {
  const deja = new Set(proposees);
  const rang = id => THEMES.findIndex(t => t.id === id);
  const l = items.filter(x => x.theme && !deja.has(x.cle) && x.texte.length <= 300)
    .sort((a, b) => rang(a.theme.id) - rang(b.theme.id) || b.texte.length - a.texte.length);
  const out = [], themes = new Set(), sources = new Map();
  for (const passe of [1, 2]) for (const x of l) {
    if (out.length >= n) break;
    if (out.includes(x) || themes.has(x.theme.id)) continue;
    if (passe === 1 && (sources.get(x.source) || 0) >= 1) continue;
    out.push(x); themes.add(x.theme.id); sources.set(x.source, (sources.get(x.source) || 0) + 1);
  }
  return out.map(x => ({ ...x,
    titre: uneLigne(`Veille harnais · ${x.theme.nom} : ${x.source} — ${x.texte}`, 150),
    constat: `Nouveauté repérée par la veille du lundi dans ${x.source} : « ${uneLigne(x.texte, 280)} ».`,
    proposition: `${x.theme.idee} Fichiers concernés : ${x.theme.cible}. À évaluer par Jacquard Évolution ; rien n'a été installé ni essayé.`,
    signal: `veille:${x.cle}` }));
}

export function createVeilleHarnais({ dossierEtat, dossierClones = () => null, dossierVeille = () => null, retours = null, fetchFn = null, reseau = () => false, journal = () => {} }) {
  const fEtat = () => join(dossierEtat(), 'etat.json');
  const lireEtat = () => { try { return JSON.parse(readFileSync(fEtat(), 'utf8')); } catch { return { vus: {}, commits: {}, proposees: [] }; } };
  /** Un passage : lit, compare, propose ≤ 3 fiches, écrit le rapport. → { sources, nouveautes, idees, fiches, rapport } */
  async function passer({ date = new Date().toISOString().slice(0, 10), maintenant = Date.now() } = {}) {
    const etat = lireEtat();
    const parSource = {}, lus = [];
    const clones = lireClones(dossierClones());
    const commitsChanges = [];
    for (const c of clones) {
      if (c.commit && etat.commits[c.source] && etat.commits[c.source] !== c.commit) commitsChanges.push(c.source);
      if (c.lignes.length) parSource[c.source] = c.lignes;
      lus.push(`${c.source} (clone${c.journal ? `, ${c.journal}` : ', sans journal des changements'}${c.commit ? `, ${c.commit.slice(0, 8)}` : ''})`);
    }
    const rv = lireRapportVeille(dossierVeille(), { maintenant });
    if (rv) { for (const [s, l] of Object.entries(rv.parSource)) parSource[`${s} (veille)`] = l; lus.push(`rapport de veille ${rv.fichier.split(/[\\/]/).pop()}`); }
    if (reseau() && fetchFn) { const d = await lireDistant(fetchFn); for (const [s, l] of Object.entries(d)) { parSource[s] = l; lus.push(`${s} (page publique)`); } }
    const nv = nouveautes(parSource, etat.vus);
    const idees = choisirIdees(nv, { proposees: etat.proposees });
    const fiches = [];
    for (const i of idees) {
      let r = null;
      try { r = retours?.signaler({ source: 'veille', titre: i.titre, constat: i.constat, proposition: i.proposition, gravite: 'idee', signal: i.signal, origine: 'serveur', prevenirFil: false }); } catch (e) { r = { ok: false, error: e.message }; }
      fiches.push({ titre: i.titre, ok: !!r?.ok, fiche: r?.fiche || null, deja: !!r?.deja, error: r?.ok ? undefined : (r?.error || 'boîte Retours indisponible') });
    }
    // État : tout ce qui a été lu est « vu » (gardé borné), commits en tête, idées proposées.
    for (const [s, l] of Object.entries(parSource)) etat.vus[s] = [...new Set([...(etat.vus[s] || []), ...l.map(t => empreinte(`${s}|${t}`))])].slice(-600);
    for (const c of clones) if (c.commit) etat.commits[c.source] = c.commit;
    etat.proposees = [...new Set([...(etat.proposees || []), ...idees.map(i => i.cle)])].slice(-300);
    etat.dernier = date;
    mkdirSync(dossierEtat(), { recursive: true });
    writeFileSync(fEtat(), JSON.stringify(etat, null, 1));
    const rapport = join(dossierEtat(), `${date}.md`);
    writeFileSync(rapport, [`# Veille des harnais — ${date}`, '', `Lu (lecture seule, rien installé) : ${lus.join(' ; ') || 'aucune source disponible'}.`,
      commitsChanges.length ? `Clones mis à jour depuis le dernier passage : ${commitsChanges.join(', ')}.` : '',
      `Nouveautés : ${nv.length} (dont ${nv.filter(x => x.theme).length} rattachées à un thème de Jacquard).`, '',
      '## Idées proposées à Jacquard Évolution (boîte Retours, gravité « idée »)', '',
      ...(idees.length ? idees.map((i, k) => `${k + 1}. **${i.theme.nom}** — ${i.source} : ${i.texte}\n   ${i.proposition}${fiches[k]?.ok ? ` (fiche ${fiches[k].fiche}${fiches[k].deja ? ', déjà notée' : ''})` : ` (fiche non écrite : ${fiches[k]?.error})`}`) : ['Aucune idée nouvelle cette semaine.']),
      ''].filter(x => x !== '').join('\n') + '\n');
    journal(`Veille des harnais : ${nv.length} nouveauté(s), ${fiches.filter(f => f.ok).length} idée(s) envoyée(s) à Jacquard Évolution`);
    return { sources: lus, nouveautes: nv.length, idees: idees.map(i => i.titre), fiches, rapport };
  }
  return { passer };
}
