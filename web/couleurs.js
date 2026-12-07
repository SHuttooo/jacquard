// Couleurs de Jacquard dans la page (30/11, « 50 nuances de bleu et de noir ») :
// - Chaque projet a sa teinte (12 teintes, web/teintes.js) : choisie par l’utilisateur (Réglages du projet, clic droit) ou
//   tirée de son identifiant, toujours la même. Tout élément qui mène à un projet (data-go, data-goto-thread,
//   data-thread-go, data-ec-ouvrir…) reçoit data-pc="<teinte>" ; web/themes.css colore l'icône du projet (barre
//   latérale, épinglés, Récents), un point dans le fil d'Ariane, les pastilles de projet des listes et cartes.
// - Types de fichiers : les étiquettes d'extension (.fcard .t) reçoivent data-ext-type (code, doc, pdf, image,
//   tableur, diapo, archive, donnees) → couleur par type.
// Décoration par observation du DOM : aucun gabarit de app.js n'a besoin de connaître ces couleurs.
import { PALETTE_PROJETS, couleurDe } from '/teintes.js';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let PROJETS = [], RACINE = 'jacquard', rafraichir = null;
const SANS = new Set(['jacquard', 'jacquard-next']); // Jacquard garde son logo ; l'évolution, son badge N-1

export function installerCouleurs({ racine, refresh } = {}) { if (racine) RACINE = racine; SANS.add(RACINE); rafraichir = refresh || null; observer(); }
export function majProjets(liste) { PROJETS = Array.isArray(liste) ? liste : []; decorer(document.body); }
export const couleurProjet = pid => couleurDe(PROJETS.find(p => p.id === pid) || { id: pid });
export const choixCouleur = pid => PROJETS.find(p => p.id === pid)?.couleur || '';

// Change la teinte d'un projet ('' = automatique). Le serveur prévient tous les écrans (événement « project »).
export async function changerCouleur(pid, couleur) {
  const r = await fetch(`/api/projects/${encodeURIComponent(pid)}`, { method: 'PATCH', headers: { 'content-type': 'application/json', 'x-jacquard-client': '1' }, credentials: 'same-origin', body: JSON.stringify({ couleur: couleur || '' }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'enregistrement impossible');
  const p = PROJETS.find(x => x.id === pid); if (p) p.couleur = couleur || null;
  decorer(document.body); rafraichir?.();
}
// Choix de teinte (Réglages du projet) : 12 pastilles + « Automatique ».
export function choixCouleurHtml(pid) {
  const choix = choixCouleur(pid), auto = couleurDe({ id: pid });
  return `<div class="reg-row pc-choix-l"><span><span class="lbl">Couleur</span><div class="sub">Sur l’icône du projet, dans la barre latérale, le fil d’Ariane et les listes.</div></span>
    <div class="pc-choix" role="radiogroup" aria-label="Couleur du projet" data-pc-pid="${esc(pid)}">
      <button type="button" class="pc-pastille pc-auto ${!choix ? 'on' : ''}" data-pc-val="" data-pc="${auto}" role="radio" aria-checked="${!choix}" title="Automatique (${esc(PALETTE_PROJETS.find(t => t.id === auto)?.nom || '')})"><span>A</span></button>
      ${PALETTE_PROJETS.map(t => `<button type="button" class="pc-pastille ${choix === t.id ? 'on' : ''}" data-pc-val="${t.id}" data-pc="${t.id}" role="radio" aria-checked="${choix === t.id}" title="${t.nom}" aria-label="${t.nom}"></button>`).join('')}
    </div></div>`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-pc-val]'); if (!b) return;
  const z = b.closest('[data-pc-pid]'); if (!z) return;
  try {
    await changerCouleur(z.dataset.pcPid, b.dataset.pcVal);
    z.querySelectorAll('[data-pc-val]').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-checked', String(on)); });
  } catch (err) { alert(err.message); }
});

// ---------- Décoration ----------
const SEL = '[data-go], [data-goto-thread], [data-thread-go], [data-ec-ouvrir], [data-rc-ouvrir], [data-pid], .scope-cur, .ar-cur, .fcard .t';
const pidDe = el => {
  const d = el.dataset;
  if (d.go) return d.go;
  const v = d.gotoThread || d.threadGo || d.ecOuvrir || d.rcOuvrir; if (v) return v.split(':')[0];
  if (d.pid) return d.pid;
  if (el.classList.contains('scope-cur') || el.classList.contains('ar-cur')) { const m = location.hash.match(/^#\/p\/([^/]+)/); return m ? decodeURIComponent(m[1]) : null; }
  return null;
};
const TYPES = { code: /^(js|mjs|cjs|ts|tsx|jsx|py|sh|ps1|bat|c|cpp|h|java|go|rs|rb|php|css|html|htm|vue|sql|yml|yaml|toml|ini)$/, pdf: /^pdf$/, doc: /^(md|txt|doc|docx|odt|rtf|tex)$/, image: /^(png|jpg|jpeg|gif|svg|webp|heic|bmp|ico)$/, tableur: /^(xls|xlsx|csv|ods|tsv)$/, diapo: /^(ppt|pptx|odp|key)$/, archive: /^(zip|tar|gz|7z|rar|bundle)$/, donnees: /^(json|xml|db|sqlite|parquet|log)$/, media: /^(mp3|wav|m4a|ogg|mp4|mov|webm|mkv)$/ };
function decorerUn(el) {
  if (el.matches('.fcard .t')) { const x = el.textContent.trim().toLowerCase(); const t = Object.keys(TYPES).find(k => TYPES[k].test(x)); if (t) { if (el.dataset.extType !== t) el.dataset.extType = t; } else delete el.dataset.extType; return; }
  const pid = pidDe(el);
  if (!pid || SANS.has(pid)) { if (el.dataset.pc && !el.closest('[data-pc-pid]')) delete el.dataset.pc; return; }
  if (el.closest('[data-pc-pid]')) return; // pastilles du choix de couleur
  const c = couleurProjet(pid); if (el.dataset.pc !== c) el.dataset.pc = c;
}
export function decorer(racine) {
  if (!racine) return;
  if (racine.nodeType === 1 && racine.matches(SEL)) decorerUn(racine);
  racine.querySelectorAll?.(SEL).forEach(decorerUn);
}
let obs = null;
function observer() {
  if (obs || !('MutationObserver' in window)) return;
  obs = new MutationObserver(l => { for (const m of l) { if (m.type === 'childList') m.addedNodes.forEach(n => n.nodeType === 1 && decorer(n)); else if (m.type === 'characterData') { const p = m.target.parentElement; if (p?.matches?.('.fcard .t')) decorerUn(p); } } });
  obs.observe(document.body, { childList: true, subtree: true });
  addEventListener('hashchange', () => document.querySelectorAll('.scope-cur, .ar-cur').forEach(decorerUn));
  decorer(document.body);
}
