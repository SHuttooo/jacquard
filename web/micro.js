// Choix du micro de la dictée (demande de l’utilisateur, 30/11 : « il faut qu'on puisse choisir quel micro on met »).
//  - Barre de saisie : petite flèche ▾ à côté du micro, ou clic droit (appui long au doigt) sur le micro : menu compact
//    (même style que les autres menus de la barre) avec les micros, le micro actuel coché et « Par défaut du système ».
//    Sans permission, les noms sont vides : une ligne « Autoriser le micro pour voir les noms » la demande.
//  - Réglages › Dictée : le même choix, avec un vumètre de test (rien n'est enregistré ni envoyé).
//  - Mémorisé par appareil (localStorage « jacquard.micro » : identifiant + libellé). Identifiant changé : retrouvé par
//    son libellé. Micro débranché : retour à « Par défaut » et toast discret. À l'écoute de « devicechange ».
//  - Toutes les captures de la dictée (clic, clic droit → menu, Ctrl+Espace, Ctrl+Alt+D de l'appli de bureau) passent
//    par ouvrirMicro() : getUserMedia({ audio: { deviceId: { exact } } }) avec le micro choisi.
const CLE = 'jacquard.micro';
const VIRTUELS = new Set(['', 'default', 'communications']); // entrées « Par défaut » / « Communications » de Windows
let D = null; // { toast, popover, closePop, esc, ic }
let dernier = { micros: [], noms: false, defaut: '' };

const lire = () => { try { const v = JSON.parse(localStorage.getItem(CLE)); return v && typeof v.id === 'string' && v.id ? v : null; } catch { return null; } };
const ecrire = v => { try { v ? localStorage.setItem(CLE, JSON.stringify({ id: v.id, label: v.label || '' })) : localStorage.removeItem(CLE); } catch {} };
const md = () => navigator.mediaDevices;
const esc = s => D?.esc ? D.esc(s) : String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// « Par défaut - Microphone (Realtek) » → « Microphone (Realtek) »
const sansPrefixe = l => String(l || '').replace(/^(Par défaut|Default|Défaut)\s*[-–:]\s*/i, '');

// Les micros du système. noms = false tant que la permission n'a pas été donnée (libellés vides).
export async function listerMicros() {
  if (!md()?.enumerateDevices) return (dernier = { micros: [], noms: false, defaut: '' });
  const tous = (await md().enumerateDevices().catch(() => [])).filter(d => d.kind === 'audioinput');
  const noms = tous.some(d => d.label);
  const micros = tous.filter(d => !VIRTUELS.has(d.deviceId)).map(d => ({ id: d.deviceId, label: d.label }));
  const defaut = sansPrefixe(tous.find(d => d.deviceId === 'default')?.label || '');
  return (dernier = { micros, noms, defaut });
}

// Le micro choisi, retrouvé dans la liste actuelle : par identifiant, sinon par libellé (l'identifiant change parfois,
// après une mise à jour du pilote ou un effacement des données du site). null = « Par défaut du système ».
export async function microChoisi({ signaler = true } = {}) {
  const c = lire(); if (!c) return null;
  const { micros, noms } = await listerMicros();
  const m = micros.find(x => x.id === c.id) || (c.label ? micros.find(x => x.label === c.label) : null);
  if (m) {
    const v = { id: m.id, label: m.label || c.label };
    if (v.id !== c.id || v.label !== c.label) ecrire(v);
    return v;
  }
  if (!noms) return c; // pas encore la permission : liste muette, on tente l'identifiant gardé
  ecrire(null);
  if (signaler) D?.toast(`Micro « ${c.label || 'choisi'} » débranché : retour au micro par défaut`);
  majTitre();
  return null;
}

// Ouvre le micro de la dictée (base = réglages audio de la dictée). Seul point d'entrée de getUserMedia pour la dictée.
export async function ouvrirMicro(base = {}) {
  const c = await microChoisi();
  if (!c) return md().getUserMedia({ audio: base });
  let flux;
  try { flux = await md().getUserMedia({ audio: { ...base, deviceId: { exact: c.id } } }); }
  catch (e) {
    if (!/Overconstrained|NotFound/i.test(e?.name || '')) throw e; // refus, micro occupé… : l'erreur d'origine
    ecrire(null); majTitre();
    D?.toast(`Micro « ${c.label || 'choisi'} » introuvable : retour au micro par défaut`);
    return md().getUserMedia({ audio: base });
  }
  const l = flux.getAudioTracks()[0]?.label;
  if (l && l !== c.label) { ecrire({ id: c.id, label: l }); majTitre(); }
  return flux;
}

function choisir(id) {
  if (!id) { ecrire(null); D?.toast('Micro : par défaut du système'); }
  else {
    const m = dernier.micros.find(x => x.id === id);
    ecrire({ id, label: m?.label || '' });
    D?.toast(`Micro : ${m?.label || 'choisi'}`);
  }
  majTitre();
  document.dispatchEvent(new CustomEvent('jacquard:micros'));
}

// Demande la permission (pour voir les noms), sans rien garder du son.
async function autoriser() {
  try { const f = await md().getUserMedia({ audio: true }); f.getTracks().forEach(t => t.stop()); }
  catch (e) { D?.toast('Micro refusé : ' + (e?.message || e?.name || 'permission refusée'), 'bad'); }
  await listerMicros();
  document.dispatchEvent(new CustomEvent('jacquard:micros'));
}

function majTitre() {
  const b = document.querySelector('#mic-choix'); if (!b) return;
  const c = lire();
  b.title = `Micro : ${c ? (c.label || 'choisi') : 'par défaut du système'} (aussi clic droit sur le micro)`;
}

const nomMicro = (m, i) => m.label || `Micro ${i + 1}`;

// ---------- Menu de la barre de saisie ----------
async function ouvrirMenu() {
  if (!D) return;
  const anc = document.querySelector('#mic'); if (!anc) return;
  if (!(await microChoisi())) await listerMicros(); // sans choix, microChoisi ne relit pas la liste
  const { micros, noms, defaut } = dernier;
  const c = lire(), cur = c?.id || '';
  const ligne = (v, nom, sub, chk, cls = '') => `<button type="button" class="pop-item${cls}" data-v="${esc(v)}">${D.ic('mic')}<span>${esc(nom)}${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</span>${chk ? '<span class="chk">✓</span>' : ''}</button>`;
  let html = `<div class="pop-label micro-pop">Micro de la dictée</div>` + ligne('', 'Par défaut du système', defaut, !cur);
  html += micros.map((m, i) => ligne(m.id, nomMicro(m, i), '', m.id === cur)).join('');
  if (c && !micros.some(m => m.id === c.id)) html += ligne(c.id, c.label || 'Micro choisi', 'pas encore vérifié', true);
  if (!noms) html += `<button type="button" class="pop-item micro-autoriser" data-v="__autoriser">${D.ic('shield')}<span>Autoriser le micro pour voir les noms</span></button>`;
  D.popover(anc, html, async v => {
    if (v === '__autoriser') { await autoriser(); return ouvrirMenu(); }
    choisir(v);
  });
}
const menuOuvert = () => { const p = document.querySelector('#popover'); return p && !p.hidden && !!p.querySelector('.micro-pop'); };

// ---------- Réglages › Dictée ----------
export function microReglageHtml() {
  return `<div class="card micro-reglage" style="padding:10px;margin:0 0 12px">
    <div class="lx-ligne"><select id="micro-sel" aria-label="Micro de la dictée" style="flex:1;min-width:0"></select><button type="button" class="btn sm" id="micro-test">Tester</button></div>
    <div class="micro-vu" aria-hidden="true"><i></i></div>
    <div class="lx-ligne"><span class="muted micro-aide" style="flex:1">Gardé sur cet appareil. Le test montre seulement le niveau du son : rien n'est enregistré ni envoyé.</span><button type="button" class="btn sm" id="micro-autoriser" hidden>Autoriser le micro pour voir les noms</button></div>
  </div>`;
}
export function brancherMicroReglage(root) {
  const sel = root.querySelector('#micro-sel'), bt = root.querySelector('#micro-test'), barre = root.querySelector('.micro-vu i'), aut = root.querySelector('#micro-autoriser');
  if (!sel) return;
  const T = { flux: null, ctx: null, raf: 0 };
  const arreter = () => {
    cancelAnimationFrame(T.raf); T.flux?.getTracks().forEach(t => t.stop()); try { T.ctx?.close(); } catch {}
    T.flux = T.ctx = null; bt.textContent = 'Tester'; bt.classList.remove('on'); barre.style.width = '0%';
  };
  const tester = async () => {
    arreter();
    try { T.flux = await ouvrirMicro({ channelCount: 1, echoCancellation: true, noiseSuppression: true }); }
    catch (e) { D?.toast('Micro indisponible : ' + (e?.message || e?.name), 'bad'); return; }
    T.ctx = new AudioContext();
    const an = T.ctx.createAnalyser(); an.fftSize = 1024; T.ctx.createMediaStreamSource(T.flux).connect(an);
    const buf = new Float32Array(an.fftSize);
    bt.textContent = 'Arrêter le test'; bt.classList.add('on');
    const tick = () => {
      if (!root.isConnected || !sel.isConnected) return arreter(); // section quittée : le micro est rendu
      an.getFloatTimeDomainData(buf); let s = 0; for (const x of buf) s += x * x;
      barre.style.width = Math.min(100, Math.round(Math.sqrt(s / buf.length) * 400)) + '%';
      T.raf = requestAnimationFrame(tick);
    };
    tick(); refaire();
  };
  const refaire = async () => {
    if (!sel.isConnected) return document.removeEventListener('jacquard:micros', refaire);
    if (!(await microChoisi({ signaler: false }))) await listerMicros();
    const { micros, noms, defaut } = dernier, c = lire();
    sel.innerHTML = `<option value="">Par défaut du système${defaut ? ' (' + esc(defaut) + ')' : ''}</option>`
      + micros.map((m, i) => `<option value="${esc(m.id)}">${esc(nomMicro(m, i))}</option>`).join('')
      + (c && !micros.some(m => m.id === c.id) ? `<option value="${esc(c.id)}">${esc(c.label || 'Micro choisi')}</option>` : '');
    sel.value = c?.id || '';
    aut.hidden = noms;
  };
  sel.onchange = () => { choisir(sel.value); if (T.flux) tester(); };
  bt.onclick = () => T.flux ? arreter() : tester();
  aut.onclick = () => autoriser();
  document.addEventListener('jacquard:micros', refaire);
  refaire();
}

// ---------- Installation ----------
export function installerMicro(deps) {
  if (D) return; D = deps;
  majTitre();
  // Flèche ▾ : en capture, pour que le clic ne referme pas aussitôt le menu (fermeture des popovers au clic ailleurs).
  document.addEventListener('click', e => {
    if (!e.target.closest?.('#mic-choix')) return;
    e.stopPropagation(); e.preventDefault();
    if (menuOuvert()) D.closePop(); else ouvrirMenu();
  }, true);
  // Clic droit (ou appui long au doigt) sur le micro : le même menu, à la place du menu contextuel général.
  document.addEventListener('contextmenu', e => {
    if (!e.target.closest?.('#mic, #mic-choix')) return;
    e.preventDefault(); e.stopPropagation(); ouvrirMenu();
  }, true);
  // Micro branché ou débranché : on revérifie le choix (retour au défaut + toast s'il a disparu) et on rafraîchit.
  let t = 0;
  md()?.addEventListener?.('devicechange', () => {
    clearTimeout(t);
    t = setTimeout(async () => {
      await microChoisi();
      document.dispatchEvent(new CustomEvent('jacquard:micros'));
      if (menuOuvert()) ouvrirMenu();
    }, 250);
  });
}
