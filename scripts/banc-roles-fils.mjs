// Banc visuel de la liste des fils (08/12/2026, fiche 962da9b1db09) : produit deux pages HTML autonomes, AVANT et APRÈS,
// rendues avec le vrai code (web/style.css, web/themes.css, web/icones.js, web/teintes.js et, après, web/fils-roles.js),
// pour en faire des captures sans navigateur dans le bac (l'atelier de Jacquard les photographie : convertir_document
// « .page.html » → png). AVANT = la feuille de style et le gabarit de la base (une seule étoile violette, liste à plat).
//   node scripts/banc-roles-fils.mjs <dossier de sortie> [--base <ref>] [--palette sombre|clair]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const R = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv.slice(2);
const opt = (n, d) => { const i = arg.indexOf(n); return i >= 0 ? arg[i + 1] : d; };
const sortie = arg.find((a, i) => !a.startsWith('--') && !(i > 0 && arg[i - 1].startsWith('--')));
if (!sortie) { console.error('usage : node scripts/banc-roles-fils.mjs <dossier> [--base <ref>] [--palette sombre|clair]'); process.exit(2); }
const BASE = opt('--base', 'next'), PALETTE = opt('--palette', 'sombre'), TON = ['clair', 'gris', 'sauge', 'sable', 'jacquard-clair'].includes(PALETTE) ? 'clair' : 'sombre';
const deBase = f => execFileSync('git', ['show', `${BASE}:${f}`], { cwd: R, encoding: 'utf8', maxBuffer: 64e6 });
const ici = f => readFileSync(join(R, f), 'utf8');

const { ICONS } = await import('../web/icones.js');
const { variablesCommunes } = await import('../web/teintes.js');
const M = await import('../web/fils-roles.js');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ic = n => `<i data-i="${n}"><svg viewBox="0 0 24 24">${ICONS[n] || ''}</svg></i>`;

// Jeu d'essai : un Pilote et ses sous-fils de rôles différents, dans tous les états.
const h = m => new Date(Date.UTC(2026, 11, 8, 12, m)).toISOString();
const FILS = [
  { id: 'P', kind: 'coordinateur', title: 'Pilote', updated_at: h(59) },
  { id: 'c1', title: 'Coder la barre des fils', role: 'codeur', role_nom: 'Codeur', parent_thread_id: 'P', updated_at: h(20) },
  { id: 'g1', title: 'Juger les captures', role: 'juge-visuel', role_nom: 'Juge visuel', parent_thread_id: 'c1', updated_at: h(50) },
  { id: 'c2', title: 'Relire le lot 30', role: 'relecteur', role_nom: 'Relecteur', parent_thread_id: 'P', updated_at: h(10) },
  { id: 'c3', title: 'Tester le filtre', role: 'testeur', role_nom: 'Testeur', parent_thread_id: 'P', updated_at: h(30) },
  { id: 'c5', title: 'Fiche du niveau 2', role: 'directeur-jeu', role_nom: 'Directeur de jeu', parent_thread_id: 'P', updated_at: h(40) },
  { id: 'c6', title: 'Essai d’un rôle neuf', role: 'astronaute', role_nom: 'Astronaute', parent_thread_id: 'P', updated_at: h(35) },
  { id: 'c7', title: 'Plan de l’architecture', role: 'architecte', role_nom: 'Architecte', parent_thread_id: 'P', updated_at: h(5) },
  { id: 'c4', title: 'Question rapide', updated_at: h(45) },
];
const ETATS = { P: 'inactif', c1: 'inactif', g1: 'en_cours', c2: 'attend', c3: 'inactif', c5: 'pause', c6: 'echec', c7: 'inactif', c4: 'inactif' };
const etatDe = t => ETATS[t.id];

function page(titre, css, threadsHtml, legende) {
  const vars = Object.entries(variablesCommunes(TON)).map(([k, v]) => `${k}: ${v};`).join(' ');
  return `<!doctype html><html lang="fr" data-palette="${PALETTE}" data-ton="${TON}" data-theme="${PALETTE}"><head><meta charset="utf-8"><title>${esc(titre)}</title>
<style>${css}</style><style>:root { ${vars} --ech: 1; }
html, body { height: auto; overflow: visible; } body { display: block; margin: 0; padding: 18px; background: var(--bg); }
#side { display: block; width: 300px; border: 1px solid var(--border); border-radius: 10px; padding: 8px 4px; position: static; transform: none; }
.banc-t { font: 600 14px system-ui, sans-serif; color: var(--text); margin: 0 0 10px; } .banc-l { font: 12px system-ui, sans-serif; color: var(--text-2); margin: 12px 0 0; max-width: 520px; line-height: 1.5; }
</style></head><body><p class="banc-t">${esc(titre)}</p><aside id="side"><div class="side-scroll"><div class="side-section" id="sec-threads">
<div class="side-label"><span id="lbl-threads">Fils du projet</span></div>${threadsHtml}</div></div></aside><p class="banc-l">${legende}</p></body></html>`;
}

// AVANT : gabarit de la base (07/12) — Pilote, fils simples récents, fils à rôle (étoile, accent), le reste ; sous-fils du
// Pilote à plat ; seule une pulsation pour un fil au travail, rien pour « t'attend », « pause » ou « échec ».
function avantHtml() {
  const coord = FILS.find(t => t.kind === 'coordinateur');
  const autres = FILS.filter(t => t !== coord).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const recent = t => ETATS[t.id] === 'en_cours';
  const liste = [coord, ...autres.filter(t => !t.role && recent(t)), ...autres.filter(t => t.role), ...autres.filter(t => !t.role && !recent(t))];
  const enfantsDe = id => liste.filter(t => t.parent_thread_id === id && id !== 'P');
  const out = []; const poser = (t, niv) => { out.push({ t, niv }); for (const k of enfantsDe(t.id)) poser(k, niv + 1); };
  for (const t of liste.filter(t => !t.parent_thread_id || t.parent_thread_id === 'P')) poser(t, 0);
  const lignes = out.map(({ t, niv }) => {
    const icon = t.kind === 'coordinateur' ? 'chat' : t.role ? 'skill' : 'chat';
    return `<button class="item${niv ? ' sous-fil' : ''}${t.role ? ' fil-a-role' : ''}" style="--niv:${niv}" title="${esc(t.title)}">${ic(icon)}<span class="lbl">${esc(t.kind === 'coordinateur' ? 'Pilote' : t.title)}</span>${ETATS[t.id] === 'en_cours' ? '<span class="pulse"></span>' : ''}</button>`;
  }).join('');
  return `<div id="threads" class="arbre">${lignes}</div>`;
}

// APRÈS : le vrai module (arbre, tri, filtre, icône de rôle, pastille d'état), même gabarit que web/app.js renderSide.
function apresHtml(filtre) {
  const arbre = M.arbreListeFils(FILS, etatDe, { filtre });
  const compte = M.compterFils(FILS.map(t => ({ t, etat: etatDe(t) })));
  const filtreHtml = `<div class="fils-filtre">${Object.entries(M.FILTRES).map(([k, nom]) => `<button type="button" class="ff-b${k === filtre ? ' on' : ''}">${nom} <span class="ff-n">${compte[k]}</span></button>`).join('')}</div>`;
  const lignes = arbre.map(({ t, niv, etat, nEnfants }) => {
    const E = M.ETATS[etat];
    const pli = nEnfants ? `<span class="fil-pli" aria-expanded="true"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></span>` : '';
    const roleIc = t.role && t.kind !== 'coordinateur' ? M.iconeRoleHtml(t.role, t.role_nom, ic, esc) : '';
    return `<button class="item${niv ? ' sous-fil' : ''}${nEnfants ? ' a-sous-fils' : ''}${t.role ? ' fil-a-role' : ''} fil-${E.classe}" style="--niv:${niv}" title="${esc(t.title)} · ${esc(E.nom)}">${pli}${roleIc || ic('chat')}<span class="lbl">${esc(t.kind === 'coordinateur' ? 'Pilote' : t.title)}</span>${t.kind === 'coordinateur' ? '' : `<span class="fil-etat ${E.classe}"></span>`}</button>`;
  }).join('');
  return `<div id="threads" class="arbre">${filtreHtml}${lignes}</div>`;
}

mkdirSync(sortie, { recursive: true });
const cssAvant = deBase('web/style.css') + '\n' + deBase('web/themes.css');
const cssApres = ici('web/style.css') + '\n' + ici('web/themes.css');
const legEtats = 'Pastille à droite : <b>jaune</b> t’attend (Relire), <b>bleu qui clignote</b> en cours (Juger), <b>violet</b> pause quota (Fiche du niveau 2), <b>rouge</b> échec (rôle inconnu : étoile olive), <b>gris</b> inactif ou fini. Icône à gauche : couleur du rôle (vert code, sarcelle vérification, orange conception, olive par défaut).';
const fichiers = {
  [`avant-${PALETTE}.page.html`]: page(`AVANT (base ${BASE}) — thème ${PALETTE}`, cssAvant, avantHtml(), 'Même étoile violette pour tous les rôles ; fils du Pilote à plat ; aucun état visible sauf la pulsation ; pas de filtre.'),
  [`apres-tous-${PALETTE}.page.html`]: page(`APRÈS — filtre Tous — thème ${PALETTE}`, cssApres, apresHtml('tous'), legEtats),
  [`apres-actifs-${PALETTE}.page.html`]: page(`APRÈS — filtre Actifs (par défaut) — thème ${PALETTE}`, cssApres, apresHtml('actifs'), 'Actifs : seulement ce qui travaille, t’attend ou est en pause ; « Coder la barre des fils » (inactif) reste montré car son sous-fil travaille.'),
};
for (const [n, html] of Object.entries(fichiers)) writeFileSync(join(sortie, n), html);
console.log(Object.keys(fichiers).map(n => join(sortie, n)).join('\n'));
