// Navigateur partagé, panneau « comme Claude » (01/12, refonte du lot 1 du 30/11).
// Le navigateur que l'agent du fil pilote s'affiche DANS la colonne de droite, en panneau encadré (comme l'aperçu et le chat
// « comme Claude ») : onglets, précédent / suivant / recharger, barre d'adresse, écran en direct, curseur de l'agent.
// l’utilisateur navigue quand il veut (barre et onglets) sans arrêter l'agent ; pour cliquer ou taper DANS la page, il prend la
// main (l'agent du fil est arrêté ; ce qu'il tape n'est jamais noté). L’utilisateur seul ouvre, prolonge et arrête
// (server/sessions-controle.mjs). Images, état, onglets et curseur arrivent en SSE (/api/controle/flux).
// Sécurité (serveur) : comptes Google et paiements bloqués dans ce navigateur ; mots de passe et boutons qui envoient,
// connectent ou paient : jamais l'agent.
const SVG = d => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const IC = {
  ecran: SVG('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  retour: SVG('<path d="M15 18l-6-6 6-6"/>'),
  avancer: SVG('<path d="M9 18l6-6-6-6"/>'),
  recharger: SVG('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  plus: SVG('<path d="M12 5v14M5 12h14"/>'),
  x: SVG('<path d="M6 6l12 12M18 6L6 18"/>'),
  cadenas: SVG('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  globe: SVG('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  main: SVG('<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7h-.5a6 6 0 0 1-4.6-2.2L3 15.5a1.6 1.6 0 0 1 2.4-2l2.6 2.5"/>'),
  replier: SVG('<path d="M15 4v16M9 9l3 3-3 3"/>'),
};
const CSS = `
#nav-direct-btn{position:relative}
#nav-direct-btn svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
#nav-direct-btn.actif{color:var(--accent)}
#nav-direct-btn.actif::after{content:'';position:absolute;top:5px;right:5px;width:7px;height:7px;border-radius:50%;background:#e33;animation:np-p 1.2s infinite}
@keyframes np-p{50%{opacity:.3}}
#nav-pane{display:none}
@media (min-width:1000px){body.nav-on #app{--right-col:min(var(--nav-w,clamp(460px,46vw,980px)),calc(100vw - var(--side-col,264px) - 380px))}}
body.nav-on #right{background:transparent;border-left:0;padding:10px 10px 10px 2px}
body.nav-on #right>.right-h,body.nav-on #right-body,body.nav-on #right-resize{display:none}
body.nav-on #nav-pane{display:flex;flex-direction:column;flex:1;min-height:0;position:relative;background:var(--bg);border:1px solid var(--border-2);border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.35);overflow:hidden}
#nav-pane svg{width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
#nav-pane button{font:inherit;color:inherit;background:transparent;border:0;cursor:pointer}
#nav-pane button:disabled{opacity:.35;cursor:default}
.np-resize{position:absolute;left:0;top:0;bottom:0;width:8px;cursor:col-resize;z-index:4}
.np-resize:hover,body.np-resizing .np-resize{background:var(--accent-faint)}
body.np-resizing{cursor:col-resize;user-select:none}
body.np-resizing #nav-pane img{pointer-events:none}
.np-onglets{display:flex;align-items:flex-end;gap:2px;padding:8px 8px 0 12px;background:var(--bg-2);min-height:42px}
.np-tabs{display:flex;gap:2px;min-width:0;flex:1 1 auto;overflow-x:auto;scrollbar-width:none}
.np-tab{display:flex;align-items:center;gap:7px;min-width:72px;max-width:210px;flex:0 1 210px;height:34px;padding:0 6px 0 10px;border-radius:9px 9px 0 0;color:var(--muted);font-size:12.5px;cursor:pointer;position:relative}
.np-tab:hover{background:var(--surface)}
.np-tab.on{background:var(--bg);color:var(--text)}
.np-tab .np-t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.np-tab .np-tx{width:20px;height:20px;border-radius:5px;display:grid;place-items:center;opacity:0}
.np-tab:hover .np-tx,.np-tab.on .np-tx{opacity:.7}
.np-tab .np-tx:hover{opacity:1;background:var(--surface-2,var(--surface))}
.np-tab .np-tx svg{width:12px;height:12px}
.np-ico{width:14px;height:14px;opacity:.75}
.np-onglets .np-btn{width:30px;height:30px;border-radius:8px;display:grid;place-items:center;color:var(--muted);margin-bottom:2px}
.np-onglets .np-btn:hover:not(:disabled),.np-barre .np-btn:hover:not(:disabled){background:var(--surface);color:var(--text)}
.np-reste{font-size:11.5px;color:var(--muted);font-variant-numeric:tabular-nums;padding:0 6px;margin-bottom:9px;white-space:nowrap}
.np-barre{display:flex;align-items:center;gap:4px;padding:6px 8px;border-bottom:1px solid var(--border)}
.np-barre .np-btn{width:30px;height:30px;border-radius:8px;display:grid;place-items:center;color:var(--text-2,var(--text))}
.np-adresse{flex:1;min-width:0;display:flex;align-items:center;gap:6px;height:32px;padding:0 10px;border-radius:16px;background:var(--bg-2);border:1px solid transparent}
.np-adresse:focus-within{border-color:var(--accent)}
.np-adresse svg{width:14px;height:14px;color:var(--muted)}
.np-adresse input{flex:1;min-width:0;background:transparent;border:0;outline:0;color:var(--text);font:inherit;font-size:13px}
.np-main{display:flex;align-items:center;gap:6px;height:30px;padding:0 10px!important;border-radius:15px;border:1px solid var(--border-2)!important;font-size:12.5px!important;white-space:nowrap}
.np-main:hover{background:var(--surface)!important}
.np-main.on{background:#2a7!important;border-color:#2a7!important;color:#fff!important}
.np-arret{height:30px;padding:0 12px!important;border-radius:15px;background:#c22!important;color:#fff!important;font-weight:600!important;font-size:12.5px!important}
.np-ecran{flex:1;min-height:0;position:relative;overflow:auto;background:#0b0b0b}
.np-ecran img{display:block;width:100%;height:auto;user-select:none;-webkit-user-drag:none}
#nav-pane.main .np-ecran{outline:3px solid #2a7;outline-offset:-3px}
#nav-pane.main .np-ecran img{cursor:default}
#nav-pane:not(.main) .np-ecran img{cursor:not-allowed}
.np-curseur{position:absolute;width:18px;height:18px;margin:-3px 0 0 -3px;pointer-events:none;transition:left .12s linear,top .12s linear;z-index:2}
.np-curseur svg{width:18px!important;height:18px!important;filter:drop-shadow(0 1px 2px rgba(0,0,0,.6))}
.np-curseur.clic::after{content:'';position:absolute;left:-9px;top:-9px;width:24px;height:24px;border-radius:50%;border:2px solid #e33;animation:np-clic .5s ease-out forwards}
@keyframes np-clic{from{transform:scale(.3);opacity:1}to{transform:scale(1.4);opacity:0}}
.np-vide{position:absolute;inset:0;display:grid;place-items:center;padding:24px;text-align:center;color:var(--text-2,var(--text));background:var(--bg)}
.np-vide .np-carte{max-width:380px}
.np-vide .np-gros{width:44px;height:44px;margin:0 auto 12px;border-radius:12px;display:grid;place-items:center;background:var(--surface);color:var(--accent)}
.np-vide .np-gros svg{width:24px;height:24px}
.np-vide h3{margin:0 0 6px;font-size:16px;font-weight:600;color:var(--text)}
.np-vide p{margin:0 0 14px;font-size:13px;line-height:1.5;color:var(--muted)}
.np-vide ul{list-style:none;margin:16px 0 0;padding:0;text-align:left;font-size:12.5px;color:var(--muted);line-height:1.5}
.np-vide li{display:flex;gap:8px;padding:3px 0}
.np-vide li::before{content:'•';color:var(--accent)}
.np-ouvrir{height:36px;padding:0 16px!important;border-radius:18px;background:var(--accent)!important;color:var(--bg)!important;font-weight:600!important}
.np-voile{position:absolute;left:50%;top:16px;transform:translateX(-50%);z-index:3;display:flex;align-items:center;gap:10px;padding:8px 8px 8px 14px;border-radius:12px;background:var(--bg-2);border:1px solid var(--border-2);box-shadow:0 8px 30px rgba(0,0,0,.4);font-size:12.5px;white-space:nowrap}
.np-voile[hidden]{display:none}
.np-pied{display:flex;align-items:center;gap:8px;padding:6px 10px;border-top:1px solid var(--border);font-size:11.5px;color:var(--muted);background:var(--bg-2)}
.np-pied .np-etat{display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.np-pied .np-pt{width:7px;height:7px;border-radius:50%;background:var(--muted);flex:none}
.np-pied .np-pt.agit{background:#e33;animation:np-p 1s infinite}
.np-pied .np-pt.main{background:#2a7}
.np-pied .grow{flex:1}
.np-pied button{color:var(--muted)!important;font-size:11.5px!important;padding:2px 6px!important;border-radius:6px}
.np-pied button:hover{background:var(--surface)!important;color:var(--text)!important}
#nav-pane.ferme .np-barre .np-btn,#nav-pane.ferme .np-adresse input,#nav-pane.ferme .np-main,#nav-pane.ferme .np-arret{pointer-events:none;opacity:.35}
#nav-pane.ferme .np-arret,#nav-pane.ferme .np-onglets .np-nouvel,#nav-pane.ferme .np-plus{display:none}
@media (max-width:999px){body.nav-on #right{padding:0}body.nav-on #nav-pane{border-radius:0;border:0}.np-resize{display:none}}
@media (max-width:760px){.np-main span{display:none}.np-reste{display:none}}
`;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hote = u => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.hostname.replace(/^www\./, '') : ''; } catch { return ''; } };
const TIROIR = () => matchMedia('(max-width: 999px)').matches;

export function installerNavigateur({ api, toast, filCourant, titreFil = () => '' }) {
  if (document.getElementById('nav-direct-btn')) return;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  // Bouton dans la barre du haut, à côté du bouton panneau : ouvre le panneau navigateur dans la colonne de droite.
  const btn = document.createElement('button'); btn.id = 'nav-direct-btn'; btn.type = 'button'; btn.className = 'icon-btn';
  btn.innerHTML = IC.ecran;
  const libelle = t => { btn.setAttribute('aria-label', t); btn.title = t + ' : le navigateur que l’agent de ce fil pilote, à voir en direct à droite'; };
  libelle('Navigateur');
  const place = document.querySelector('#top .top-right [data-act=toggle-right]');
  if (place) place.before(btn); else (document.querySelector('#top .top-right') || document.body).append(btn);

  const pan = document.createElement('section'); pan.id = 'nav-pane'; pan.className = 'ferme'; pan.setAttribute('aria-label', 'Navigateur partagé'); pan.tabIndex = -1;
  pan.innerHTML = `<div class="np-resize" title="Glisser pour élargir le navigateur (double-clic : largeur d’origine)" aria-hidden="true"></div>
    <header class="np-onglets"><div class="np-tabs" role="tablist" aria-label="Onglets"></div>
      <button type="button" class="np-btn np-nouvel" title="Nouvel onglet" aria-label="Nouvel onglet">${IC.plus}</button>
      <span class="grow" style="flex:1"></span><span class="np-reste" title="Temps restant (Prolonger : en bas)"></span>
      <button type="button" class="np-btn np-cacher" title="Replier le navigateur (il continue ; le bouton de la barre du haut le rouvre)" aria-label="Replier le navigateur">${IC.replier}</button></header>
    <div class="np-barre">
      <button type="button" class="np-btn" data-nav="retour" title="Page précédente" aria-label="Page précédente">${IC.retour}</button>
      <button type="button" class="np-btn" data-nav="avancer" title="Page suivante" aria-label="Page suivante">${IC.avancer}</button>
      <button type="button" class="np-btn" data-nav="recharger" title="Recharger" aria-label="Recharger">${IC.recharger}</button>
      <form class="np-adresse" autocomplete="off"><span class="np-cad">${IC.globe}</span><input name="u" placeholder="Adresse ou recherche" spellcheck="false" aria-label="Adresse"></form>
      <button type="button" class="np-main" title="Cliquer et taper toi-même dans la page (l’agent du fil est arrêté ; rien de ce que tu tapes n’est noté)">${IC.main}<span>Prendre la main</span></button>
      <button type="button" class="np-arret" title="Arrêter le navigateur partagé (Échap deux fois)">Arrêter</button>
    </div>
    <div class="np-ecran"><img alt="Écran du navigateur piloté par l’agent" hidden>
      <span class="np-curseur" hidden aria-hidden="true"><svg viewBox="0 0 18 18"><path d="M2 1 L2 15 L6 11 L9 17 L11 16 L8 10 L14 10 Z" fill="#e33" stroke="#fff" stroke-width="1.2"/></svg></span>
      <div class="np-voile" hidden><span>Pour cliquer dans la page, prends la main : l’agent s’arrête.</span><button type="button" class="np-main np-main2">${IC.main}<span>Prendre la main</span></button></div>
      <div class="np-vide"></div></div>
    <footer class="np-pied"><span class="np-pt"></span><span class="np-etat"></span><span class="grow"></span><button type="button" class="np-plus" title="Prolonger de 15 minutes (2 h au plus)">+15 min</button></footer>`;
  const droite = document.getElementById('right');
  (droite || document.body).prepend(pan);
  const $ = s => pan.querySelector(s);
  const img = $('img'), vide = $('.np-vide'), reste = $('.np-reste'), tabs = $('.np-tabs'), champ = $('.np-adresse input'), voile = $('.np-voile');
  let es = null, etat = { ouverte: false }, tic = null, onglets = { onglets: [], retour: false, avancer: false }, agitJusqua = 0, saisie = false;

  // ---------- Afficher / replier le panneau dans la colonne de droite ----------
  // Tiroir (< 1000 px) : visible seulement si le tiroir de droite est ouvert (il se referme quand la fenêtre change de taille).
  const visible = () => document.body.classList.contains('nav-on') && (!TIROIR() || document.body.classList.contains('right-open'));
  const montrer = (oui = true) => {
    document.body.classList.toggle('nav-on', oui);
    if (oui) { if (TIROIR()) document.body.classList.add('right-open'); else document.body.classList.remove('no-right'); ouvrirFlux(); envoyerTaille(); }
    else if (TIROIR()) document.body.classList.remove('right-open');
    btn.setAttribute('aria-pressed', String(oui));
  };
  // Largeur propre au navigateur (plus large que l'Activité) : bord gauche du panneau, gardée sur l'appareil.
  (() => {
    const poignee = $('.np-resize'), cle = 'jacquard.navW';
    const borne = w => Math.round(Math.max(420, Math.min(w, innerWidth - (document.getElementById('side')?.getBoundingClientRect().width || 0) - 380)));
    const appliquer = w => { if (w) document.documentElement.style.setProperty('--nav-w', `${borne(w)}px`); else document.documentElement.style.removeProperty('--nav-w'); };
    appliquer(Number(localStorage.getItem(cle)) || 0);
    poignee.addEventListener('pointerdown', e => {
      if (e.button !== 0) return; e.preventDefault(); poignee.setPointerCapture?.(e.pointerId); document.body.classList.add('np-resizing');
      const bouge = ev => { const w = borne(innerWidth - ev.clientX - 10); appliquer(w); localStorage.setItem(cle, String(w)); };
      const fin = () => { document.body.classList.remove('np-resizing'); poignee.removeEventListener('pointermove', bouge); poignee.removeEventListener('pointerup', fin); envoyerTaille(); };
      poignee.addEventListener('pointermove', bouge); poignee.addEventListener('pointerup', fin); poignee.addEventListener('pointercancel', fin);
    });
    poignee.addEventListener('dblclick', () => { localStorage.removeItem(cle); appliquer(0); envoyerTaille(); });
  })();

  // ---------- État de la session ----------
  const majReste = () => { if (!etat.ouverte) { reste.textContent = ''; return; } const s = Math.max(0, Math.round((Date.parse(etat.echeance) - Date.now()) / 1000)); reste.textContent = `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`; };
  const majPied = () => {
    const pt = $('.np-pt'), txt = $('.np-etat');
    if (!etat.ouverte) { pt.className = 'np-pt'; txt.textContent = 'Fermé · rien ne tourne'; return; }
    const agit = Date.now() < agitJusqua;
    pt.className = 'np-pt' + (etat.main ? ' main' : agit ? ' agit' : '');
    const fil = titreFil(etat.thread_id);
    txt.textContent = etat.main ? 'Tu as la main · l’agent est arrêté · rien de ce que tu tapes n’est noté'
      : `${agit ? 'L’agent agit' : 'L’agent pilote'}${fil ? ` · fil « ${fil} »` : ''} · rien n’est envoyé, payé ou soumis sans ton clic`;
  };
  const videHtml = () => etat.ouverte
    ? `<div class="np-carte"><p>En attente de la première image…</p></div>`
    : `<div class="np-carte"><div class="np-gros">${IC.ecran}</div><h3>Navigateur de Jacquard</h3>
        <p>L’agent du fil ouvert navigue ici pendant que tu regardes. Tu peux changer d’onglet, revenir en arrière ou reprendre la main à tout moment.</p>
        <button type="button" class="np-ouvrir">Ouvrir pour ce fil · 30 min</button>
        <ul><li>Rien n’est envoyé, payé ou soumis sans ton clic.</li><li>Mots de passe et codes : toi seul, en prenant la main.</li><li>Google : seulement par les connecteurs, jamais ici.</li><li>Les connexions restent d’une session à l’autre (profil à part sur le NAS).</li></ul></div>`;
  const appliquer = e => {
    const etaitOuverte = etat.ouverte;
    etat = e || { ouverte: false };
    btn.classList.toggle('actif', !!etat.ouverte);
    libelle(etat.ouverte ? 'Navigateur · en direct' : 'Navigateur');
    pan.classList.toggle('ferme', !etat.ouverte);
    pan.classList.toggle('main', !!etat.main);
    for (const b of pan.querySelectorAll('.np-main')) { b.classList.toggle('on', !!etat.main); b.querySelector('span').textContent = etat.main ? 'Rendre la main' : 'Prendre la main'; }
    if (etat.main) voile.hidden = true;
    if (!etat.ouverte) { img.hidden = true; $('.np-curseur').hidden = true; onglets = { onglets: [], retour: false, avancer: false }; rendreOnglets(); }
    if (!etat.ouverte || etaitOuverte !== etat.ouverte) { vide.innerHTML = videHtml(); vide.hidden = etat.ouverte && !img.hidden; }
    clearInterval(tic); if (etat.ouverte) tic = setInterval(() => { majReste(); majPied(); }, 1000); majReste(); majPied();
  };

  // ---------- Onglets et barre d'adresse ----------
  const rendreOnglets = () => {
    const l = onglets.onglets || [];
    tabs.innerHTML = l.length ? l.map(o => {
      const t = o.titre && o.titre !== o.url ? o.titre : (hote(o.url) || (o.url === 'about:blank' ? 'Nouvel onglet' : o.url));
      return `<div class="np-tab${o.suivi ? ' on' : ''}" role="tab" aria-selected="${o.suivi}" data-onglet="${esc(o.id)}" title="${esc(o.titre || '')}\n${esc(o.url)}"><span class="np-ico">${IC.globe}</span><span class="np-t">${esc(t)}</span><button type="button" class="np-tx" data-fermer="${esc(o.id)}" aria-label="Fermer l’onglet">${IC.x}</button></div>`;
    }).join('') : `<div class="np-tab on"><span class="np-ico">${IC.globe}</span><span class="np-t">${etat.ouverte ? 'Nouvel onglet' : 'Navigateur'}</span></div>`;
    const s = l.find(o => o.suivi);
    if (!saisie) champ.value = s && s.url !== 'about:blank' && !s.url.startsWith('data:') ? s.url : '';
    $('.np-cad').innerHTML = s && /^https:/.test(s.url) ? IC.cadenas : IC.globe;
    $('[data-nav=retour]').disabled = !etat.ouverte || !onglets.retour;
    $('[data-nav=avancer]').disabled = !etat.ouverte || !onglets.avancer;
    $('[data-nav=recharger]').disabled = !etat.ouverte;
  };
  const nav = async b => { try { await api('/api/controle/nav', { method: 'POST', body: b }); } catch (e) { toast(e.message); } };
  tabs.addEventListener('click', e => {
    const f = e.target.closest('[data-fermer]'); if (f) { e.stopPropagation(); return nav({ action: 'fermer', id: f.dataset.fermer }); }
    const o = e.target.closest('[data-onglet]'); if (o && !o.classList.contains('on')) nav({ action: 'onglet', id: o.dataset.onglet });
  });
  tabs.addEventListener('auxclick', e => { const o = e.target.closest('[data-onglet]'); if (o && e.button === 1) nav({ action: 'fermer', id: o.dataset.onglet }); });
  $('.np-nouvel').onclick = () => nav({ action: 'nouvel' }).then(() => champ.focus());
  for (const b of pan.querySelectorAll('[data-nav]')) b.onclick = () => nav({ action: b.dataset.nav });
  champ.addEventListener('focus', () => { saisie = true; champ.select(); });
  champ.addEventListener('blur', () => { saisie = false; setTimeout(rendreOnglets, 0); });
  champ.addEventListener('keydown', e => { if (e.key === 'Escape') { champ.blur(); } });
  $('.np-adresse').addEventListener('submit', e => { e.preventDefault(); const v = champ.value.trim(); if (!v) return; champ.blur(); nav({ action: 'aller', url: v }); });

  // ---------- Flux en direct ----------
  const ouvrirFlux = () => {
    if (es || !etat.ouverte) return;
    es = new EventSource('/api/controle/flux');
    es.addEventListener('image', ev => { img.src = `data:image/jpeg;base64,${ev.data}`; if (img.hidden) { img.hidden = false; vide.hidden = true; } });
    es.addEventListener('etat', ev => { try { appliquer(JSON.parse(ev.data)); if (!etat.ouverte) fermerFlux(); } catch {} });
    es.addEventListener('onglets', ev => { try { onglets = JSON.parse(ev.data); rendreOnglets(); } catch {} });
    // Curseur de l'agent : où il bouge la souris et où il clique (cercle rouge), sur l'image en direct.
    es.addEventListener('curseur', ev => { try {
      const c = JSON.parse(ev.data); const k = $('.np-curseur'); k.hidden = img.hidden; k.style.left = (c.fx * img.clientWidth) + 'px'; k.style.top = (c.fy * img.clientHeight) + 'px';
      if (c.k === 'clic') { k.classList.remove('clic'); void k.offsetWidth; k.classList.add('clic'); }
      if (!etat.main) { agitJusqua = Date.now() + 3000; majPied(); }
    } catch {} });
  };
  const fermerFlux = () => { try { es?.close(); } catch {} es = null; };

  // Taille de la page = taille de l'écran du panneau (envoyée quand le panneau change de taille).
  let tTaille = null;
  const envoyerTaille = () => { clearTimeout(tTaille); tTaille = setTimeout(() => {
    const e = $('.np-ecran'); if (!etat.ouverte || !visible() || !e.clientWidth) return;
    api('/api/controle/taille', { method: 'POST', body: { w: e.clientWidth, h: e.clientHeight } }).catch(() => {});
  }, 350); };
  if (window.ResizeObserver) new ResizeObserver(envoyerTaille).observe($('.np-ecran'));

  // ---------- Ouvrir, arrêter, prolonger, prendre la main ----------
  const ouvrir = async () => {
    const fil = filCourant();
    if (!fil) { toast('Ouvre d’abord le fil dont l’agent pilotera le navigateur'); return; }
    try {
      const r = await api('/api/controle/ouvrir', { method: 'POST', body: { thread_id: fil, minutes: 30 } });
      appliquer(r.session); montrer(true);
      toast('Navigateur ouvert pour ce fil (30 min). Dis à l’agent ce qu’il doit y faire.');
    } catch (e) { toast(e.message); }
  };
  const arreter = async () => { try { await api('/api/controle/arreter', { method: 'POST', body: {} }); toast('Navigateur arrêté'); } catch (e) { toast(e.message); } appliquer({ ouverte: false }); fermerFlux(); };
  vide.addEventListener('click', e => { if (e.target.closest('.np-ouvrir')) ouvrir(); });
  btn.onclick = () => montrer(!visible());
  $('.np-cacher').onclick = () => montrer(false);
  $('.np-arret').onclick = arreter;
  $('.np-plus').onclick = async () => { try { const r = await api('/api/controle/prolonger', { method: 'POST', body: { minutes: 15 } }); appliquer(r.session); if (r.plafond) toast('2 h au plus'); } catch (e) { toast(e.message); } };
  const basculerMain = async () => { try { const r = await api('/api/controle/main', { method: 'POST', body: { prendre: !etat.main } }); appliquer(r.session); if (r.session.main) { pan.focus(); toast('Tu as la main : clique et tape dans la page. L’agent est arrêté.'); } else toast('Main rendue : écris à l’agent pour qu’il continue.'); } catch (e) { toast(e.message); } };
  for (const b of pan.querySelectorAll('.np-main')) b.onclick = basculerMain;

  // Reprendre la main : clics, défilement et touches envoyés au navigateur de session ; l'agent est arrêté.
  const envoyer = b => api('/api/controle/entree', { method: 'POST', body: b }).catch(e => toast(e.message));
  const pos = e => { const r = img.getBoundingClientRect(); return { fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height }; };
  img.addEventListener('click', e => {
    if (etat.main) { pan.focus(); envoyer({ type: 'clic', ...pos(e) }); return; }
    voile.hidden = false; clearTimeout(voile._t); voile._t = setTimeout(() => { voile.hidden = true; }, 4000);
  });
  img.addEventListener('wheel', e => { if (!etat.main) return; e.preventDefault(); envoyer({ type: 'molette', ...pos(e), dy: e.deltaY }); }, { passive: false });
  pan.addEventListener('keydown', e => {
    if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); champ.focus(); return; }
    if (!etat.main || e.target.closest('button, input, form')) return;
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) { e.preventDefault(); envoyer({ type: 'texte', texte: e.key }); }
    else if (['Enter', 'Backspace', 'Tab', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown', 'Delete', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) { e.preventDefault(); envoyer({ type: 'touche', touche: e.key }); }
  });
  pan.addEventListener('paste', e => { if (!etat.main || e.target.closest('input')) return; const t = e.clipboardData?.getData('text'); if (t) { e.preventDefault(); envoyer({ type: 'texte', texte: t }); } });
  // Échap deux fois de suite (moins d'une seconde) : arrêt d'urgence.
  let echap = 0; document.addEventListener('keydown', e => { if (e.key !== 'Escape' || !etat.ouverte || e.target === champ) return; const t = Date.now(); if (t - echap < 1000) arreter(); echap = t; });

  appliquer({ ouverte: false }); rendreOnglets();
  api('/api/controle').then(e => { appliquer(e); if (e.ouverte) { montrer(true); api('/api/controle/onglets').then(o => { onglets = o; rendreOnglets(); }).catch(() => {}); } }).catch(() => { btn.hidden = true; });
}
