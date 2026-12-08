// Classement vivant (30/11) — côté interface : retour rapide 👍 / 👎 après l'usage d'un skill (ligne discrète du fil),
// note / rang / usages / tendance / origine des skills dans Réglages › Bibliothèque, et les classements des autres
// catégories (modèles par tâche, rôles, MCP, outils) avec la veille (imports, suggestions MCP à installer soi-même).
// Côté serveur : server/classement.mjs, server/skills-vivants.mjs ; routes /api/classement*.

let X = null; // { api, toast, esc, rafraichir }
const pct = n => `${Math.round((n ?? 0) * 100)} %`;
const fleche = t => t === 'hausse' ? '↗' : t === 'baisse' ? '↘' : '→';
const etoiles = n => { const e = Math.max(0, Math.min(5, Math.round((n ?? 0) * 5))); return '★'.repeat(e) + '☆'.repeat(5 - e); };
const echap = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pastille = (t, titre = '', cls = '') => `<span class="cl-p ${cls}" title="${echap(titre)}">${echap(t)}</span>`;
const STYLE = `<style id="cl-style">.cl-p{font-size:12px;border:1px solid currentColor;border-radius:8px;padding:0 6px;margin-left:4px;opacity:.8;white-space:nowrap}
.cl-p.bad{color:var(--bad,#c44)}.cl-p.ok{color:var(--ok,#3a3)}.cl-vote{background:none;border:1px solid transparent;border-radius:8px;cursor:pointer;padding:0 4px;font-size:14px;opacity:.55}
.cl-vote:hover,.cl-vote.on{opacity:1;border-color:currentColor}.m-ev.sk{gap:6px}.cl-et{letter-spacing:1px;font-size:12px;opacity:.85;margin-left:6px}
.cl-tab{width:100%;border-collapse:collapse;font-size:13px}.cl-tab td,.cl-tab th{padding:3px 6px;border-bottom:1px solid var(--line,#8883);text-align:left}</style>`;
const assurerStyle = () => { if (!document.getElementById('cl-style')) document.head.insertAdjacentHTML('beforeend', STYLE); };

/** Ligne du fil après l'usage d'un skill : « 📚 Skill utilisé : « x » 👍 👎 » (facultatif, discret). */
import { ic } from './icones.js'; // jeu d'icônes commun (V1 Jacquard)
export function retourSkillHtml(m, meta, { heure = '' } = {}) {
  assurerStyle();
  const l = meta.skill_retour || [];
  const btn = (k, v, t) => `<button class="cl-vote ${k.vote === v ? 'on' : ''}" data-skvote="${m.id}|${echap(k.nom)}|${k.vote === v ? 0 : v}" title="${v > 0 ? 'Utile' : 'Pas content'} (${echap(k.nom)})">${t}</button>`;
  return `<div class="m-ev sk" data-sk-retour="${m.id}"><span class="m-ev-l"></span><span class="muted">${ic('book')} ${l.length > 1 ? 'Skills utilisés' : 'Skill utilisé'} :</span>${l.map(k => `<span><code>${echap(k.nom)}</code>${btn(k, 1, '👍')}${btn(k, -1, '👎')}</span>`).join(' ')}${heure}<span class="m-ev-l"></span></div>`;
}

/** Pastilles d'un skill dans la Bibliothèque : note, rang, usages, tendance, état, et 👍 / 👎. */
export function noteSkillHtml(k) {
  assurerStyle();
  if (k.note == null) return '';
  const rang = k.sur > 1 ? `${k.rang}${k.rang === 1 ? 'er' : 'e'} sur ${k.sur}${k.groupe ? ` · ${k.groupe}` : ''}` : 'seul de sa catégorie';
  return `<span class="cl-et" title="Note ${pct(k.note)} (${k.signaux || 0} signaux pondérés)">${etoiles(k.note)}</span>${pastille(pct(k.note), 'note bayésienne')}${pastille(rang, 'rang parmi les skills qui couvrent la même tâche')}`
    + `${pastille(`${k.usages || 0} usage${k.usages > 1 ? 's' : ''}`)}${pastille(fleche(k.tendance), `tendance (30 jours) : ${k.tendance}`)}`
    + `${k.essai ? pastille('à l’essai', 'importé : note de départ prudente') : ''}${k.sorti ? pastille('hors sélection', 'durablement mal noté : plus proposé par défaut (jamais supprimé)', 'bad') : ''}${k.force === 'inclus' ? pastille('remis par toi', '', 'ok') : ''}`
    + `${k.source ? ` <a href="${echap(k.source)}" target="_blank" rel="noopener" class="muted" style="font-size:12px">source${k.licence ? ` (${echap(k.licence)})` : ''}</a>` : ''}`
    + ` <button class="cl-vote" data-clvote="skill|${echap(k.nom)}|1" title="Bon skill">👍</button><button class="cl-vote" data-clvote="skill|${echap(k.nom)}|-1" title="Pas content">👎</button>`
    + `${k.sorti ? `<button class="btn sm ghost" data-clforce="skill|${echap(k.nom)}|inclus">Remettre</button>` : ''}`;
}
/** Tri des skills côté interface : par note (score de classement), sortis en dernier. */
export const trierParNote = l => [...l].sort((a, b) => (a.sorti - b.sorti) || (b.score ?? 0) - (a.score ?? 0));

const NOMS = { modele: 'Modèles par type de tâche', role: 'Rôles', mcp: 'Serveurs MCP et connecteurs (par capacité)', outil: 'Outils' };
function tableau(cat, l) {
  if (!l?.length) return '';
  const lignes = l.slice(0, cat === 'outil' ? 15 : 40).map(c => `<tr class="${c.sorti ? 'muted' : ''}"><td>${echap(c.groupe)}</td><td>${c.rang}/${c.sur}</td><td><code>${echap(c.id)}</code>${c.sorti ? pastille('hors sélection', '', 'bad') : ''}</td>`
    + `<td><span class="cl-et">${etoiles(c.note)}</span> ${pct(c.note)}</td><td>${c.usages}</td><td>${fleche(c.tendance)}</td>`
    + `<td><button class="cl-vote" data-clvote="${cat}|${echap(c.id)}|1">👍</button><button class="cl-vote" data-clvote="${cat}|${echap(c.id)}|-1">👎</button>${c.sorti ? `<button class="btn sm ghost" data-clforce="${cat}|${echap(c.id)}|inclus">Remettre</button>` : ''}</td></tr>`).join('');
  return `<details class="sub" ${cat === 'modele' ? 'open' : ''}><summary><b>${NOMS[cat] || cat}</b> (${l.length})</summary><table class="cl-tab"><tr><th>Tâche</th><th>Rang</th><th>Candidat</th><th>Note</th><th>Usages</th><th>Tendance</th><th></th></tr>${lignes}</table></details>`;
}
function veilleHtml(v) {
  if (!v) return '';
  const st = { attente: 'en attente', importe: 'skill importé', rien: 'rien de sûr trouvé', suggestions: 'suggestions MCP' };
  const besoins = (v.besoins || []).slice(0, 8).map(b => { let r = {}; try { r = JSON.parse(b.resultat || '{}'); } catch {} return `<li>${echap(b.fr || b.en)} — ${echap(st[b.statut] || b.statut)}${r.nom ? ` : <code>${echap(r.nom)}</code>` : ''}${r.raison ? ` <span class="muted">(${echap(r.raison)})</span>` : ''}</li>`; }).join('');
  const imports = (v.imports || []).slice(0, 8).map(i => { let r = []; try { r = JSON.parse(i.raisons || '[]'); } catch {} return `<li>${i.statut === 'importe' ? ic('check') : ic('ban')} <a href="${echap(i.url)}" target="_blank" rel="noopener">${echap(i.depot)} › ${echap(i.nom)}</a>${i.licence ? ` (${echap(i.licence)})` : ''}${r.length ? ` <span class="muted">— ${echap(r.join(' ; '))}</span>` : ''}</li>`; }).join('');
  const sugg = (v.suggestions || []).map(s => `<div class="reg-row"><span><span class="lbl"><a href="${echap(s.url)}" target="_blank" rel="noopener">${echap(s.nom)}</a>${pastille(`${s.etoiles} ★`)}${pastille(s.licence)}</span><div class="sub">${echap(s.description)}</div></span><button class="btn sm ghost" data-clsugg-x="${s.id}">Écarter</button></div>`).join('');
  return `<h4>Veille (skills et MCP)</h4>
    <p class="muted" style="margin-top:0">Quand aucun skill ne couvre une demande, Jacquard lit des collections publiques de skills (GitHub, lecture seule, aucun mot de ta demande envoyé), vérifie licence, réputation et sécurité, réécrit en français et ajoute le skill « à l’essai ». ${v.actif ? `Active (${v.imports_du_jour}/${v.plafonds.imports_par_jour} imports aujourd’hui).` : 'Coupée ici.'}</p>
    <div style="display:flex;gap:6px;flex-wrap:wrap"><input id="cl-besoin" placeholder="Chercher un skill pour… (ex. revue de code, présentation)" style="flex:1;min-width:200px"><button class="btn sm" data-clveille="1">Chercher maintenant</button></div>
    ${besoins ? `<details class="sub"><summary>Besoins notés</summary><ul>${besoins}</ul></details>` : ''}${imports ? `<details class="sub"><summary>Imports</summary><ul>${imports}</ul></details>` : ''}
    ${sugg ? `<h4>Serveurs MCP suggérés</h4><p class="muted" style="margin-top:0">Un MCP exécute du code : Jacquard ne l’installe jamais. Ouvre la source et ajoute-le toi-même dans les connecteurs si tu veux.</p>${sugg}` : ''}`;
}
/** Remplit la section « Classements » de la Bibliothèque (asynchrone). */
export async function remplirClassements(el) {
  if (!el || !X) return;
  assurerStyle();
  try {
    const d = await X.api('/api/classement');
    el.innerHTML = `<h4>Classements</h4><p class="muted" style="margin-top:0">Même principe que les skills pour tout ce qui est interchangeable : chaque usage est noté (👍 / 👎, critiques dans tes messages suivants, erreurs, refus du garde, rétrospective), les anciens descendent doucement, ~10 % d’essais d’un concurrent, et les durablement mauvais sortent de la sélection par défaut (jamais supprimés).</p>
      ${Object.entries(d.categories || {}).map(([c, l]) => tableau(c, l)).join('') || '<p class="muted">Pas encore d’usage noté.</p>'}${veilleHtml(d.veille)}`;
  } catch (err) { el.innerHTML = `<p class="bad">${echap(err.message)}</p>`; }
}

/** Délégation des clics (une fois) ; rafraichir = redessiner la Bibliothèque après un vote. */
export function installerClassement(o) {
  const premier = !X; X = { ...(X || {}), ...o };
  if (!premier) return;
  document.addEventListener('click', async e => {
    const sk = e.target.closest?.('[data-skvote]'), cv = e.target.closest?.('[data-clvote]'), cf = e.target.closest?.('[data-clforce]'), sx = e.target.closest?.('[data-clsugg-x]'), cw = e.target.closest?.('[data-clveille]');
    if (!sk && !cv && !cf && !sx && !cw) return;
    e.preventDefault();
    try {
      if (sk) { const [message_id, nom, vote] = sk.dataset.skvote.split('|'); await X.api('/api/classement/vote', { method: 'POST', body: { message_id: Number(message_id), nom, vote: Number(vote) } }); X.toast(Number(vote) ? 'Merci, c’est noté' : 'Retour retiré'); return; }
      if (cv) { const [categorie, candidat, vote] = cv.dataset.clvote.split('|'); const r = await X.api('/api/classement/vote', { method: 'POST', body: { categorie, candidat, vote: Number(vote) } }); X.toast(`Noté : ${candidat} → ${pct(r.stats?.note)}`); }
      if (cf) { const [categorie, candidat, force] = cf.dataset.clforce.split('|'); await X.api('/api/classement/force', { method: 'PUT', body: { categorie, candidat, force } }); X.toast(`${candidat} remis dans la sélection`); }
      if (sx) { await X.api(`/api/classement/suggestions/${sx.dataset.clsuggX}`, { method: 'DELETE' }); }
      if (cw) { const b = document.getElementById('cl-besoin')?.value || ''; X.toast('Veille lancée…'); const r = await X.api('/api/classement/veille', { method: 'POST', body: { besoin: b } }); X.toast(r.importes?.length ? `Importé : ${r.importes.join(', ')}` : r.erreur ? `Veille : ${r.erreur}` : 'Rien de sûr trouvé pour l’instant'); }
      X.rafraichir?.();
    } catch (err) { X.toast(err.message, 'bad'); }
  });
}
