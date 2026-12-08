// Page « Bourse » (v2, 29/11) : portefeuille, titres surveillés, convictions, radar (IPO, nouvelles places), conseils IA.
// Tout se met à jour tout seul côté serveur ; aucun ordre réel n'existe.
// 01/12 : l'onglet « Portefeuille » (premier, par défaut) affiche Wealthfolio en plein cadre ; son url vient de l'entrée
// « wealthfolio » de config/modules-externes.yaml (GET /api/modules-externes, une seule source). L'ancien portefeuille
// (carnet local / Ghostfolio, qui nourrit les conseils IA) devient le dernier onglet « Carnet Jacquard ».
// 01/12 soir (v2) : Wealthfolio occupe toute la zone centrale (classe vue-cadre sur #view : pas de largeur max, la page
// Jacquard ne défile plus, seul Wealthfolio défile). Sa navigation passe par de petits boutons à droite de la barre
// d'onglets (NAV_WF : vraies routes de Wealthfolio) qui changent l'adresse du cadre ; sa barre latérale est masquée par
// la feuille de style que le relais du NAS (:8446) lui ajoute (docs : deploy/nas/wealthfolio-cadre/).
const eur = (n, dev = 'EUR') => (n == null ? '—' : Number(n).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { style: 'currency', currency: dev || 'EUR' }));
const nb = (n) => (n == null ? '—' : Number(n).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { maximumFractionDigits: 4 }));
const signe = (n) => (n == null ? '' : n > 0 ? 'color:var(--ok)' : n < 0 ? 'color:var(--bad)' : '');
const pct = (n) => (n == null ? '' : `${n > 0 ? '+' : ''}${Number(n).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { maximumFractionDigits: 2 })} %`);
const aujourdhui = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
const quand = (iso) => { if (!iso) return 'jamais'; const d = new Date(iso); return d.toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { timeZone: 'Europe/Paris', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const jour = (d) => (d ? new Date(d + 'T12:00:00Z').toLocaleDateString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { day: 'numeric', month: 'short', year: 'numeric' }) : '?');
const ONGLETS = [['portefeuille', 'Portefeuille'], ['surveilles', 'Surveillés'], ['convictions', 'Convictions'], ['radar', 'Radar'], ['conseils', 'Conseils IA'], ['carnet', 'Carnet Jacquard']];
// Vues internes rattachées à un onglet de la barre (« ajouter » = sous-vue du carnet).
const PARENT = { ajouter: 'carnet' };
const MODULE_PORTEFEUILLE = 'wealthfolio';
// Navigation de Wealthfolio (routes lues dans son code : menu principal + import), dans l'ordre de son menu.
export const NAV_WF = [['/dashboard', 'Tableau de bord'], ['/holdings', 'Positions'], ['/activities', 'Activités'], ['/insights', 'Analyses'], ['/goals', 'Objectifs'], ['/import', 'Importer'], ['/settings', 'Réglages']];
const ICONE_APART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';

function courbe(points) {
  if (!points || points.length < 2) return '<div class="muted">La courbe apparaîtra dès qu\'il y aura quelques jours d\'historique.</div>';
  const W = 640, H = 160, g = 44, b = 20;
  const vals = points.map((p) => p.valeur);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (max === min) { max += 1; min -= 1; }
  const x = (i) => g + (i / (points.length - 1)) * (W - g - 8);
  const y = (v) => 8 + (1 - (v - min) / (max - min)) * (H - b - 8);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.valeur).toFixed(1)}`).join(' ');
  const fmt = (n) => Math.round(n).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'));
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img" aria-label="Valeur du portefeuille dans le temps">
    <line x1="${g}" y1="${y(max)}" x2="${W - 8}" y2="${y(max)}" stroke="var(--border)" stroke-dasharray="3 3"/>
    <line x1="${g}" y1="${y(min)}" x2="${W - 8}" y2="${y(min)}" stroke="var(--border)" stroke-dasharray="3 3"/>
    <text x="${g - 6}" y="${y(max) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${fmt(max)}</text>
    <text x="${g - 6}" y="${y(min) + 4}" text-anchor="end" font-size="10" fill="var(--muted)">${fmt(min)}</text>
    <text x="${g}" y="${H - 4}" font-size="10" fill="var(--muted)">${points[0].date}</text>
    <text x="${W - 8}" y="${H - 4}" text-anchor="end" font-size="10" fill="var(--muted)">${points.at(-1).date}</text>
    <path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>
  </svg>`;
}

// Barres de répartition (poids en %), sans bibliothèque.
function barres(lignes) {
  if (!lignes.length) return '';
  return `<div class="card">${lignes.map((l) => `<div style="display:flex;align-items:center;gap:8px;margin:4px 0">
    <span style="width:38%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${l.titre}">${l.titre}</span>
    <span style="flex:1;height:8px;border-radius:4px;background:var(--surface-2);overflow:hidden"><i style="display:block;height:100%;width:${Math.min(100, l.pct || 0)}%;background:var(--accent)"></i></span>
    <span class="muted" style="width:56px;text-align:right">${(l.pct ?? 0).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'), { maximumFractionDigits: 1 })} %</span></div>`).join('')}</div>`;
}

export async function renderBourse(v, { api, esc, toast, md, confirmer = async t => confirm(t) }) {
  let onglet = 'portefeuille';
  try { onglet = sessionStorage.getItem('bourse-onglet') || 'portefeuille'; } catch {}
  if (!ONGLETS.some(([id]) => id === onglet) && !PARENT[onglet]) onglet = 'portefeuille';
  const D = {};
  const $ = (s) => v.querySelector(s);

  const charges = {
    portefeuille: async () => { D.modext = await api('/api/modules-externes'); },
    carnet: async () => { [D.resume, D.histo, D.gf] = await Promise.all([api('/api/bourse/resume'), api('/api/bourse/historique'), api('/api/bourse/ghostfolio').catch(() => ({}))]); },
    surveilles: async () => { D.suivis = await api('/api/bourse/suivis'); },
    convictions: async () => { D.conv = await api('/api/bourse/convictions'); },
    radar: async () => { [D.radar, D.actus] = await Promise.all([api('/api/bourse/radar'), api('/api/bourse/actualites').catch(() => ({ actualites: [] }))]); },
    conseils: async () => { [D.conseils, D.conv] = await Promise.all([api('/api/bourse/conseils'), api('/api/bourse/convictions')]); },
    ajouter: async () => { [D.ops, D.gf] = await Promise.all([api('/api/bourse/operations'), api('/api/bourse/ghostfolio').catch(() => ({}))]); },
  };

  const aller = (id) => { onglet = id; try { sessionStorage.setItem('bourse-onglet', onglet); } catch {} afficher(); };
  let tour = 0; // un clic plus récent (ou une autre page) l'emporte sur un chargement lent
  async function afficher() {
    const moi = ++tour;
    const actif = PARENT[onglet] || onglet;
    const plein = onglet === 'portefeuille';
    v.classList.toggle('vue-cadre', plein);
    v.innerHTML = `<div class="pane${plein ? ' bw-pane' : ''}"><h2>Bourse</h2>
      <div class="b-tete"><div class="seg-p" role="tablist">${ONGLETS.map(([id, t]) => `<button role="tab" data-onglet="${id}" class="${id === actif ? 'on' : ''}" aria-selected="${id === actif}">${t}</button>`).join('')}</div>${plein ? '<nav class="bw-nav" aria-label="Navigation de Wealthfolio"></nav>' : ''}</div>
      <div id="b-corps"><div class="muted">Chargement…</div></div>
      ${onglet === 'portefeuille' ? '' : `<div class="card-s muted" style="margin-top:18px">Jacquard suit et propose ; il ne passe jamais d'ordre et n'a accès à aucun courtier. Ce n'est pas un conseil en investissement personnalisé.</div>`}</div>`;
    v.querySelectorAll('[data-onglet]').forEach((b) => { b.onclick = () => aller(b.dataset.onglet); });
    const racine = v.firstElementChild;
    const perime = () => moi !== tour || !racine?.isConnected;
    try { await charges[onglet](); } catch (e) { if (!perime()) $('#b-corps').innerHTML = `<div class="card"><div class="card-s">${esc(e.message)}</div></div>`; return; }
    if (perime()) return;
    ({ portefeuille, surveilles, convictions, radar, conseils, carnet, ajouter })[onglet]();
  }
  const corps = (html) => { const c = $('#b-corps'); if (c) c.innerHTML = html; };

  // ---------- Portefeuille : Wealthfolio en plein cadre ----------
  // Même logique que web/modules-externes.js : contenu mixte refusé d'avance, et message clair si rien n'a chargé en 12 s.
  function portefeuille() {
    const m = (D.modext?.modules || []).find((x) => x.id === MODULE_PORTEFEUILLE);
    if (!m) {
      corps(`<div class="card"><div class="card-s">Wealthfolio n'est pas déclaré : ajoute l'entrée « ${MODULE_PORTEFEUILLE} » (avec son url) dans config/modules-externes.yaml.${(D.modext?.erreurs || []).length ? `<br>Entrées écartées : ${D.modext.erreurs.map(esc).join(' ; ')}` : ''}</div></div>`);
      return;
    }
    const mixte = location.protocol === 'https:' && m.url.startsWith('http:');
    const base = m.url.replace(/\/+$/, '');
    // « Ouvrir à part » : Wealthfolio d'origine (url_apart, avec sa propre navigation) ; à défaut, la même adresse.
    const apart = (m.url_apart || m.url).replace(/\/+$/, '');
    let page = '/dashboard';
    try { const p = sessionStorage.getItem('bourse-wf'); if (NAV_WF.some(([r]) => r === p)) page = p; } catch {}
    const nav = $('.bw-nav');
    if (nav && !mixte) nav.innerHTML = NAV_WF.map(([r, t]) => `<button type="button" data-wf="${r}" class="${r === page ? 'on' : ''}" aria-current="${r === page ? 'page' : 'false'}">${t}</button>`).join('')
      + `<a class="bw-apart" href="${esc(apart + page)}" target="_blank" rel="noopener noreferrer" title="Ouvrir Wealthfolio à part" aria-label="Ouvrir Wealthfolio à part">${ICONE_APART}</a>`;
    corps(`<div class="bw">
      <p class="mx-msg" ${mixte ? '' : 'hidden'}>${mixte ? `Wealthfolio est en http alors que Jacquard est ouvert en https : le navigateur refuse de l’afficher ici. <a href="${esc(m.url_apart || m.url)}" target="_blank" rel="noopener noreferrer">Ouvrir à part ↗</a>` : ''}</p>
      ${mixte ? '' : `<iframe class="bw-cadre" src="${esc(base + page)}" title="Wealthfolio" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"></iframe>`}
    </div>`);
    const f = $('.bw-cadre'); if (!f) return;
    // Un bouton = une page de Wealthfolio : on change l'adresse du cadre (même session, cookie gardé par le navigateur).
    nav?.querySelectorAll('[data-wf]').forEach((b) => {
      b.onclick = () => {
        page = b.dataset.wf; f.src = base + page;
        try { sessionStorage.setItem('bourse-wf', page); } catch {}
        nav.querySelectorAll('[data-wf]').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-current', on ? 'page' : 'false'); });
        const a = nav.querySelector('.bw-apart'); if (a) a.href = apart + page;
      };
    });
    let charge = false;
    f.addEventListener('load', () => { charge = true; }, { once: true });
    setTimeout(() => {
      if (charge || !f.isConnected) return;
      const msg = $('.bw .mx-msg');
      if (msg) { msg.hidden = false; msg.textContent = `Wealthfolio ne répond pas ici (${m.url}) : le conteneur est peut-être arrêté, ou le site refuse d’être affiché dans Jacquard. Essaie « Ouvrir à part ».`; }
    }, 12000);
  }

  // ---------- Carnet Jacquard (ancien portefeuille : carnet local, ou Ghostfolio s'il est relié) ----------
  function carnet() {
    const r = D.resume, t = r.totaux, gf = D.gf || {};
    const carte = (titre, val, sub, style = '') =>
      `<div class="card grow" style="min-width:150px"><div class="card-s">${titre}</div><div class="card-h" style="font-size:18px;${style}">${val}</div><div class="card-s">${sub || '&nbsp;'}</div></div>`;
    const sourceTxt = r.source === 'ghostfolio'
      ? `Portefeuille tenu par <b>Ghostfolio</b> (cours mis à jour chaque jour automatiquement).${gf.url_publique ? ` <a href="${esc(gf.url_publique)}" target="_blank" rel="noopener">Ouvrir Ghostfolio</a>` : ''}`
      : 'Carnet local de Jacquard : il sert aux conseils IA (en pourcentages). Ton vrai portefeuille est dans l\'onglet « Portefeuille » (Wealthfolio).';
    const pos = r.positions.map((p) => `<tr>
      <td>${esc(p.nom)}<br><span class="muted">${esc(String(p.symbole || '').toUpperCase())}${p.classe ? ' · ' + esc(p.classe) : ''}</span></td>
      <td>${nb(p.quantite)}</td><td>${p.cours != null ? eur(p.cours, p.devise) : '<span class="muted">—</span>'}</td><td>${eur(p.valeur)}</td>
      <td style="${signe(p.perf_pct ?? p.plus_value_latente_pct)}">${pct(p.perf_pct ?? p.plus_value_latente_pct) || '—'}</td><td>${p.poids_pct ?? 0} %</td></tr>`).join('');
    // Répartition par secteur (Ghostfolio) sinon par ligne.
    const sect = new Map();
    for (const p of r.positions) for (const s of (p.secteurs?.length ? p.secteurs : [p.classe || 'Autre'])) sect.set(s, (sect.get(s) || 0) + (p.poids_pct || 0) / (p.secteurs?.length || 1));
    const courbePts = r.courbe?.length ? r.courbe : D.histo.points;
    corps(`<div class="card"><div class="card-s">${sourceTxt}${r.repli ? `<br><span style="color:var(--warn)">${esc(r.repli)}</span>` : ''}</div></div>
      <div class="card-row" style="align-items:stretch">
        ${carte('Valeur', eur(t.valeur), r.date_dernier_cours ? 'Cours du ' + esc(r.date_dernier_cours) : '')}
        ${carte('Investi', eur(t.investi), '')}
        ${carte('+/- latente', eur(t.plus_value_latente), pct(t.plus_value_latente_pct), signe(t.plus_value_latente))}
        ${carte('Dividendes', eur(t.dividendes), t.plus_value_realisee != null ? 'Réalisé : ' + eur(t.plus_value_realisee) : '')}
      </div>
      <div class="sub-label">Positions</div>
      ${r.positions.length ? `<div class="m-body"><table><thead><tr><th>Titre</th><th>Qté</th><th>Cours</th><th>Valeur</th><th>Perf.</th><th>Poids</th></tr></thead><tbody>${pos}</tbody></table></div>`
        : '<div class="card"><div class="card-s">Aucune position dans le carnet. Ton portefeuille se tient dans l\'onglet « Portefeuille » (Wealthfolio, bouton « Importer ») ; le carnet ne sert qu\'aux conseils IA.</div></div>'}
      ${sect.size ? `<div class="sub-label">Répartition</div>${barres([...sect].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, x]) => ({ titre: esc(k), pct: x })))}` : ''}
      <div class="sub-label">Valeur dans le temps</div><div class="card">${courbe(courbePts)}</div>
      <div class="card-row"><button class="btn" id="b-maj">Mettre à jour maintenant</button><button class="btn" data-sous="ajouter">Ajouter au carnet</button><span class="muted" id="b-maj-res">Mise à jour automatique toutes les 15 min.</span></div>`);
    $('[data-sous="ajouter"]').onclick = () => aller('ajouter');
    $('#b-maj').onclick = async (e) => {
      e.target.disabled = true; $('#b-maj-res').textContent = 'Récupération des cours…';
      try { const x = await api('/api/bourse/cours/actualiser?force=1', { method: 'POST' }); toast(`${x.cotations.reussis.length} cours à jour${x.cotations.echecs.length ? `, ${x.cotations.echecs.length} échec(s)` : ''}`); await afficher(); }
      catch (err) { toast(err.message, 'bad'); e.target.disabled = false; }
    };
  }

  // ---------- Recherche de titres (réutilisée) ----------
  function brancherRecherche(champ, zone, choisir) {
    let minuterie = null;
    champ.oninput = () => {
      clearTimeout(minuterie);
      const q = champ.value.trim();
      if (q.length < 2) { zone.innerHTML = ''; return; }
      minuterie = setTimeout(async () => {
        try {
          const r = await api('/api/bourse/recherche?q=' + encodeURIComponent(q));
          zone.innerHTML = r.titres.length ? `<div class="files">${r.titres.map((x, i) => `<div><span class="grow"><b>${esc(x.nom)}</b> <span class="muted">${esc(x.symbole)} · ${esc(x.bourse)} · ${esc(x.type)}${x.secteur ? ' · ' + esc(x.secteur) : ''}</span></span><button class="btn sm" data-i="${i}">Choisir</button></div>`).join('')}</div>` : '<div class="muted">Aucun titre trouvé.</div>';
          zone.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => choisir(r.titres[Number(b.dataset.i)]); });
        } catch (e) { zone.innerHTML = `<div class="muted">${esc(e.message)}</div>`; }
      }, 350);
    };
  }

  // ---------- Surveillés ----------
  function surveilles() {
    const s = D.suivis.suivis;
    corps(`<div class="card"><div class="card-s">Les titres que tu veux garder à l'œil. Cours mis à jour automatiquement (dernière fois : ${esc(quand(D.suivis.maj))}).</div>
      <label class="field" style="margin-top:8px">Ajouter un titre, un ETF, de l'or, une crypto…<input id="r-q" placeholder="ex. Nvidia, LVMH, or, ETF MSCI World, Bitcoin" autocomplete="off"></label><div id="r-res"></div></div>
      ${s.length ? `<div class="m-body"><table><thead><tr><th>Titre</th><th>Cours</th><th>Jour</th><th>Mis à jour</th><th></th></tr></thead><tbody>${s.map((x) => `<tr>
        <td>${esc(x.nom || x.symbole)}<br><span class="muted">${esc(x.symbole)}${x.bourse ? ' · ' + esc(x.bourse) : ''}</span></td>
        <td>${x.prix != null ? eur(x.prix, x.devise) : '—'}</td><td style="${signe(x.variation_pct)}">${pct(x.variation_pct) || '—'}</td>
        <td class="muted">${esc(quand(x.maj))}</td><td><button class="btn sm" data-retirer="${esc(x.symbole)}">Retirer</button></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="muted">Aucun titre surveillé.</div>'}`);
    brancherRecherche($('#r-q'), $('#r-res'), async (t) => {
      try { await api('/api/bourse/suivis', { method: 'POST', body: { symbole: t.symbole, nom: t.nom, bourse: t.bourse, type: t.type } }); toast(`${t.nom} ajouté`); await afficher(); }
      catch (e) { toast(e.message, 'bad'); }
    });
    v.querySelectorAll('[data-retirer]').forEach((b) => { b.onclick = async () => { try { await api('/api/bourse/suivis/' + encodeURIComponent(b.dataset.retirer), { method: 'DELETE' }); await afficher(); } catch (e) { toast(e.message, 'bad'); } }; });
  }

  // ---------- Convictions ----------
  function convictions(edit = null) {
    const c = D.conv.convictions;
    const f = edit || {};
    const etoiles = (n) => '●'.repeat(n) + '○'.repeat(3 - n);
    corps(`<div class="card"><div class="card-s">Ce en quoi tu crois sur le long terme. Les conseils IA partent de là. Copie tenue à jour dans Suivi${D.conv.copie_suivi ? ` (<span class="muted">${esc(D.conv.copie_suivi)}</span>)` : ''}, sans aucun montant.</div></div>
      ${c.length ? `<div class="files">${c.map((x) => `<div style="${x.actif ? '' : 'opacity:.55'}"><span class="grow"><b>${esc(x.theme)}</b> <span title="force ${x.force}/3" style="color:var(--accent)">${etoiles(x.force)}</span>${x.horizon ? ` <span class="muted">· ${esc(x.horizon)}</span>` : ''}${x.texte ? `<br><span class="muted">${esc(x.texte)}</span>` : ''}</span>
        <button class="btn sm" data-modif="${x.id}">Modifier</button><button class="btn sm" data-suppr="${x.id}">Retirer</button></div>`).join('')}</div>`
        : '<div class="muted">Aucune conviction notée. Exemples : « Intelligence artificielle », « Énergie », « Or ».</div>'}
      <div class="sub-label">${edit ? 'Modifier la conviction' : 'Ajouter une conviction'}</div>
      <form id="f-conv" class="card">
        <div class="card-row" style="align-items:flex-end">
          <label class="field grow"><span>Thème</span><input name="theme" required maxlength="120" value="${esc(f.theme || '')}" placeholder="ex. Intelligence artificielle"></label>
          <label class="field"><span>Force</span><select name="force">${[1, 2, 3].map((n) => `<option value="${n}" ${Number(f.force || 2) === n ? 'selected' : ''}>${['faible', 'moyenne', 'forte'][n - 1]}</option>`).join('')}</select></label>
          <label class="field"><span>Horizon</span><input name="horizon" value="${esc(f.horizon || '')}" placeholder="ex. 10 ans"></label>
        </div>
        <label class="field"><span>Pourquoi tu y crois (tes mots)</span><textarea name="texte" rows="3" maxlength="2000" placeholder="ex. l'IA va transformer tous les métiers ; je préfère les fournisseurs de puces et d'énergie">${esc(f.texte || '')}</textarea></label>
        ${edit ? `<label class="field" style="flex-direction:row;gap:6px;align-items:center"><input type="checkbox" name="actif" ${f.actif ? 'checked' : ''}> Active</label>` : ''}
        <div class="card-row"><button class="btn primary" type="submit">${edit ? 'Enregistrer' : 'Ajouter'}</button>${edit ? '<button class="btn" type="button" id="c-ann">Annuler</button>' : ''}</div>
      </form>`);
    const form = $('#f-conv');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const o = Object.fromEntries(new FormData(form));
      if (edit) o.actif = form.elements.actif.checked;
      try {
        D.conv = { ...D.conv, ...(await api(edit ? `/api/bourse/convictions/${edit.id}` : '/api/bourse/convictions', { method: edit ? 'PUT' : 'POST', body: o })) };
        toast(edit ? 'Conviction modifiée' : 'Conviction ajoutée'); convictions();
      } catch (err) { toast(err.message, 'bad'); }
    };
    if (edit) $('#c-ann').onclick = () => convictions();
    v.querySelectorAll('[data-modif]').forEach((b) => { b.onclick = () => convictions(c.find((x) => x.id === Number(b.dataset.modif))); });
    v.querySelectorAll('[data-suppr]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmer('Retirer cette conviction ?', { ok: 'Retirer', danger: true })) return;
        try { D.conv = { ...D.conv, ...(await api('/api/bourse/convictions/' + b.dataset.suppr, { method: 'DELETE' })) }; convictions(); } catch (e) { toast(e.message, 'bad'); }
      };
    });
  }

  // ---------- Radar ----------
  function radar() {
    const r = D.radar;
    const ligne = (x, date) => `<div><span class="muted" style="width:96px">${esc(jour(x.date))}</span><span class="grow"><b>${esc(x.titre)}</b> <span class="muted">${esc(x.symbole || '')} · ${esc(x.place || '')}${x.detail?.prix ? ` · ${esc(x.detail.prix)} $` : ''}${x.detail?.montant_usd ? ` · levée ${Math.round(x.detail.montant_usd / 1e6).toLocaleString((globalThis.JACQUARD_LOCALE || 'fr-FR'))} M$` : ''}${x.detail?.site ? ` · <a href="${esc(x.detail.site)}" target="_blank" rel="noopener">site</a>` : ''}</span></span></div>`;
    const bloc = (titre, liste, vide) => `<div class="sub-label">${titre} (${liste.length})</div>${liste.length ? `<div class="files">${liste.slice(0, 25).map((x) => ligne(x)).join('')}</div>` : `<div class="muted">${vide}</div>`}`;
    const actus = D.actus.actualites || [];
    corps(`<div class="card"><div class="card-s">Mis à jour tout seul (dernière fois : ${esc(quand(r.maj))}). Sources : ${r.sources.map(esc).join(' ; ')}.</div>
      <div class="card-row"><button class="btn" id="rad-maj">Mettre à jour maintenant</button></div></div>
      ${bloc('IPO à venir', r.ipo_a_venir, 'Aucune IPO annoncée pour l\'instant.')}
      ${bloc('IPO récentes', r.ipo_recentes, 'Aucune.')}
      ${bloc('Dossiers d\'introduction déposés (date pas encore fixée)', r.ipo_deposees, 'Aucun.')}
      ${bloc('Nouvelles places de marché (12 derniers mois)', r.places, r.places_maj ? 'Aucune nouvelle place.' : 'Liste ISO pas encore lue.')}
      <div class="sub-label">Actualités liées à tes convictions et à tes titres surveillés</div>
      ${actus.length ? `<div class="files">${actus.map((n) => `<div><span class="muted" style="width:96px">${esc(quand(n.date))}</span><span class="grow"><a href="${esc(n.lien)}" target="_blank" rel="noopener noreferrer">${esc(n.titre)}</a> <span class="muted">· ${esc(n.source)} · ${esc(n.sujet)}</span></span></div>`).join('')}</div>`
        : '<div class="muted">Ajoute des convictions ou des titres surveillés pour voir leurs actualités.</div>'}
      <div class="card-s muted" style="margin-top:8px">Le calendrier IPO couvre les marchés américains (Nasdaq, NYSE) ; aucune source gratuite fiable ne donne encore celui d'Euronext.</div>`);
    $('#rad-maj').onclick = async (e) => {
      e.target.disabled = true;
      try { const x = await api('/api/bourse/radar/actualiser', { method: 'POST' }); toast(`${x.ipo} IPO, ${x.places} place(s)${x.erreurs.length ? ` — ${x.erreurs.join(' ; ')}` : ''}`, x.erreurs.length ? 'warn' : ''); await afficher(); }
      catch (err) { toast(err.message, 'bad'); e.target.disabled = false; }
    };
  }

  // ---------- Conseils IA ----------
  function conseils() {
    const l = D.conseils.conseils;
    const nConv = D.conv.convictions.filter((c) => c.actif).length;
    const etat = (t) => (!t ? 'introuvable' : ({ fait: 'prêt', a_valider: 'prêt (à relire)', en_cours: 'en cours…', a_faire: 'en attente' })[t.etat] || t.etat);
    corps(`<div class="card"><div class="card-s">Jacquard analyse ton portefeuille (en pourcentages, jamais les montants), tes ${nConv} conviction(s) active(s) et le radar, vérifie l'actualité sur le web, puis écrit ses idées dans le projet Bourse. Il le fait aussi tout seul chaque dimanche à 18 h.</div>
      <label class="field" style="margin-top:8px">Une question précise ? (facultatif)<input id="q-conseil" maxlength="1000" placeholder="ex. comment renforcer mon exposition à l'énergie sans trop de risque ?"></label>
      <div class="card-row"><button class="btn primary" id="go-conseil">Demander des conseils</button><button class="btn" id="voir-envoi">Voir ce qui est envoyé à l'IA</button></div><div id="b-apercu-ia"></div></div>
      <div class="sub-label">Derniers conseils</div>
      ${l.length ? `<div class="files">${l.map((c) => `<div><span class="muted" style="width:120px">${esc(quand(c.cree_le.replace(' ', 'T') + 'Z'))}</span><span class="grow">${esc(c.question || (c.origine === 'hebdo' ? 'Conseils de la semaine' : 'Conseils généraux'))} <span class="muted">· ${esc(etat(c.tache))}</span></span>${c.task_id ? `<a class="btn sm" href="#/p/bourse">Lire</a>` : ''}</div>`).join('')}</div>` : '<div class="muted">Aucun conseil demandé pour l\'instant.</div>'}`);
    $('#go-conseil').onclick = async (e) => {
      e.target.disabled = true;
      try { const r = await api('/api/bourse/conseils', { method: 'POST', body: { question: $('#q-conseil').value } }); toast(`Analyse lancée (tâche #${r.task_id}) : le résultat arrive dans le projet Bourse`); await afficher(); }
      catch (err) { toast(err.message, 'bad'); e.target.disabled = false; }
    };
    $('#voir-envoi').onclick = async () => {
      try { const r = await api('/api/bourse/conseils/apercu'); $('#b-apercu-ia').innerHTML = `<pre style="white-space:pre-wrap;max-height:320px;overflow:auto;margin-top:8px" class="card-s">${esc(r.contexte)}</pre>`; } catch (e) { toast(e.message, 'bad'); }
    };
  }

  // ---------- Ajouter au carnet (sous-vue de « Carnet Jacquard ») ----------
  function ajouter() {
    const ops = D.ops.operations, gf = D.gf || {};
    const gfBloc = gf.configure && gf.joignable && gf.relie ? `<div class="card-s">Relié à Ghostfolio : chaque opération ajoutée ici y part aussi, et Ghostfolio suit ensuite les cours tout seul.${gf.url_publique ? ` <a href="${esc(gf.url_publique)}" target="_blank" rel="noopener">Ouvrir Ghostfolio</a>` : ''}</div>`
      : '<div class="card-s">Carnet local de Jacquard (pour les conseils IA).</div>';
    corps(`<div class="card-row"><button class="btn sm" data-sous="carnet">← Carnet Jacquard</button></div>
      <div class="card">${gfBloc}<div class="card-s" style="margin-top:6px">Pour ton vrai portefeuille, importe plutôt le CSV de ton courtier dans Wealthfolio : onglet « Portefeuille », bouton <b>Importer</b>.</div></div>
      <div class="sub-label">Le plus simple : l'export de ton courtier</div>
      <div class="card"><div class="card-s">Exporte l'historique de tes opérations en CSV depuis ton courtier, puis colle-le ici avec l'en-tête <kbd>date;type;symbole;nom;quantite;prix;frais</kbd> (type : achat, vente, dividende, frais).</div>
        <label class="field" style="margin-top:8px"><textarea id="c-texte" rows="5" placeholder="date;type;symbole;nom;quantite;prix;frais"></textarea></label>
        <div class="card-row"><button class="btn" id="c-apercu">Aperçu</button><button class="btn primary" id="c-ok" disabled>Confirmer l'import</button></div><div id="c-res"></div></div>
      <div class="sub-label">Ou une opération</div>
      <div class="card">
        <label class="field">Chercher le titre<input id="o-q" placeholder="ex. Michelin, MSCI World, or" autocomplete="off"></label><div id="o-res"></div>
        <form id="f-op" style="margin-top:12px">
          <div class="card-row" style="align-items:flex-end">
            <label class="field"><span>Date</span><input type="date" name="date" value="${aujourdhui()}" required></label>
            <label class="field"><span>Type</span><select name="type"><option>achat</option><option>vente</option><option>dividende</option><option>frais</option><option>depot</option><option>retrait</option></select></label>
            <label class="field"><span>Symbole</span><input name="symbole" placeholder="AIR.PA"></label>
            <label class="field"><span>Nom</span><input name="nom" placeholder="Michelin"></label>
          </div>
          <div class="card-row" style="align-items:flex-end">
            <label class="field"><span>Quantité</span><input name="quantite" inputmode="decimal"></label>
            <label class="field"><span>Prix unitaire (ou montant)</span><input name="prix" inputmode="decimal" required></label>
            <label class="field"><span>Frais</span><input name="frais" inputmode="decimal" value="0"></label>
            <label class="field grow"><span>Note</span><input name="note"></label>
          </div>
          <button class="btn primary" type="submit">Enregistrer l'opération</button>
        </form>
      </div>
      <div class="sub-label">Opérations notées dans Jacquard (${ops.length})</div>
      ${ops.length ? `<div class="files">${ops.map((o) => `<div><span class="muted" style="width:82px">${esc(o.date)}</span><b style="width:70px">${esc(o.type)}</b>
        <span class="grow">${esc(o.nom || o.symbole || '')} <span class="muted">${o.quantite != null ? nb(o.quantite) : ''}${o.prix != null ? ' × ' + eur(o.prix) : ''}${o.frais ? ' (frais ' + eur(o.frais) + ')' : ''}${o.note ? ' · ' + esc(o.note) : ''}</span></span>
        <button class="btn sm" data-del="${o.id}">Supprimer</button></div>`).join('')}</div>` : '<div class="muted">Aucune opération notée.</div>'}`);

    $('[data-sous="carnet"]').onclick = () => aller('carnet');
    const form = $('#f-op');
    brancherRecherche($('#o-q'), $('#o-res'), (t) => { form.elements.symbole.value = t.symbole; form.elements.nom.value = t.nom; $('#o-res').innerHTML = ''; form.elements.quantite.focus(); });
    const apresEnvoi = (r) => { const g = r.ghostfolio; if (g && !g.envoye && gf.relie) toast(g.raison, 'warn'); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      try { const r = await api('/api/bourse/operations', { method: 'POST', body: Object.fromEntries(new FormData(form)) }); toast(r.ghostfolio?.envoye ? 'Opération enregistrée et envoyée à Ghostfolio' : 'Opération enregistrée'); apresEnvoi(r); await afficher(); }
      catch (err) { toast(err.message, 'bad'); }
    };
    if ($('#gf-relier')) $('#gf-relier').onclick = async (e) => {
      e.target.disabled = true;
      try { const r = await api('/api/bourse/ghostfolio/relier', { method: 'POST' }); toast(`Ghostfolio relié${r.envoi?.envoye ? `, ${r.envoi.nombre} opération(s) copiée(s)` : ''}`); await afficher(); }
      catch (err) { toast(err.message, 'bad'); e.target.disabled = false; }
    };
    v.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        if (!await confirmer('Supprimer cette opération du carnet de Jacquard ?', { ok: 'Supprimer', danger: true })) return;
        try { const r = await api('/api/bourse/operations/' + b.dataset.del, { method: 'DELETE' }); if (r.ghostfolio) toast(r.ghostfolio, 'warn'); await afficher(); }
        catch (err) { toast(err.message, 'bad'); }
      };
    });
    async function envoyerCsv(conf) {
      const r = await fetch('/api/bourse/import-csv' + (conf ? '?confirmer=1' : ''), { method: 'POST', headers: { 'content-type': 'text/csv; charset=utf-8' }, body: $('#c-texte').value });
      const j = await r.json();
      if (!r.ok && !j.erreurs) throw new Error(j.error || 'Erreur ' + r.status);
      return j;
    }
    $('#c-apercu').onclick = async () => {
      try {
        const r = await envoyerCsv(false);
        $('#c-res').innerHTML = `<div class="card-s" style="margin-top:8px">${r.lignes.length} ligne(s) valide(s), ${r.erreurs.length} erreur(s).</div>`
          + (r.erreurs.length ? `<div class="files">${r.erreurs.map((x) => `<div style="color:var(--bad)">Ligne ${x.ligne} : ${esc(x.erreur)}</div>`).join('')}</div>` : '')
          + (r.lignes.length ? `<div class="m-body"><table><thead><tr><th>Date</th><th>Type</th><th>Symbole</th><th>Qté</th><th>Prix</th><th>Frais</th></tr></thead><tbody>${r.lignes.map((l) => `<tr><td>${esc(l.date)}</td><td>${esc(l.type)}</td><td>${esc(l.symbole)}</td><td>${nb(l.quantite)}</td><td>${eur(l.prix)}</td><td>${eur(l.frais)}</td></tr>`).join('')}</tbody></table></div>` : '');
        $('#c-ok').disabled = !(r.lignes.length && !r.erreurs.length);
      } catch (err) { toast(err.message, 'bad'); }
    };
    $('#c-ok').onclick = async () => {
      try { const r = await envoyerCsv(true); toast(`${r.nombre} opération(s) importée(s)${r.ghostfolio?.envoye ? ' et envoyées à Ghostfolio' : ''}`); apresEnvoi(r); await afficher(); }
      catch (err) { toast(err.message, 'bad'); }
    };
  }

  await afficher();
}
