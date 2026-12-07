// Côté interface du pont des pages interactives (server/pages-pont.mjs, 01/12/2026).
// Une page affichée par Jacquard (dans un message ou dans l'aperçu à côté) ne peut parler qu'ici, par postMessage :
//   - theme         : on lui donne les couleurs du thème de Jacquard (et de nouveau quand le thème change) ;
//   - etat-lire / etat-ecrire : état JSON gardé à côté de la page, par la route du projet (/page-etat) ;
//   - envoyer       : un message dans le fil, SEULEMENT après l'accord de l’utilisateur (boîte de confirmation qui montre le
//                     texte ; « toujours pour cette page » le retient jusqu'au rechargement de Jacquard).
// Seuls les cadres de pages de Jacquard sont écoutés (source = la fenêtre d'un de nos iframes « rendu=1 ») ; le projet et
// le chemin viennent de l'adresse de CE cadre, jamais du message.
let X = null;
const accordes = new Set();

const VARS = [['--j-fond', '--o-bg'], ['--j-surface', '--o-surface'], ['--j-surface-2', '--o-surface-2'], ['--j-texte', '--o-text'], ['--j-discret', '--o-muted'], ['--j-accent', '--o-accent'], ['--j-trait', '--o-line'], ['--j-bon', '--o-ok'], ['--j-alerte', '--o-attn'], ['--j-erreur', '--o-bad']];
export function theme() {
  const cs = getComputedStyle(document.documentElement), vars = {};
  for (const [j, o] of VARS) { const v = cs.getPropertyValue(o).trim(); if (v) vars[j] = v; }
  const fond = cs.getPropertyValue('--o-bg').trim();
  let sombre = true;
  const m = fond.match(/^#([0-9a-f]{6})$/i);
  if (m) { const n = parseInt(m[1], 16); sombre = (((n >> 16) & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 128; }
  return { vars, sombre };
}

// Cadre (iframe de page) dont vient le message → { iframe, pid, chemin }.
function cadreDe(source) {
  for (const f of document.querySelectorAll('iframe')) {
    if (f.contentWindow !== source) continue;
    let u; try { u = new URL(f.src, location.href); } catch { return null; }
    const m = u.pathname.match(/^\/api\/projects\/([\w-]+)\/(brut|page-version)$/);
    if (!m || u.origin !== location.origin) return null;
    if (m[2] === 'brut' && u.searchParams.get('rendu') !== '1') return null;
    const chemin = u.searchParams.get('chemin') || '';
    if (!/\.html?$/i.test(chemin)) return null;
    return { iframe: f, pid: decodeURIComponent(m[1]), chemin };
  }
  return null;
}

async function traiter(e) {
  const m = e.data;
  if (!m || m.jacquard !== 1 || typeof m.type !== 'string') return;
  const c = cadreDe(e.source);
  if (!c) return;
  const repondre = r => { try { e.source.postMessage({ jacquardReponse: 1, id: m.id, ...r }, '*'); } catch {} };
  const url = `/api/projects/${encodeURIComponent(c.pid)}/page-etat?chemin=${encodeURIComponent(c.chemin)}`;
  try {
    if (m.type === 'theme') return repondre({ theme: theme() });
    if (m.type === 'hauteur') return ajusterHauteur(c.iframe, m.donnees?.h, e.source);
    if (m.type === 'etat-lire') return repondre({ resultat: (await X.api(url)).etat ?? null });
    if (m.type === 'etat-ecrire') return repondre({ resultat: await X.api(url, { method: 'POST', body: { etat: m.donnees?.etat ?? null } }) });
    if (m.type === 'envoyer') {
      const texte = String(m.donnees?.texte || '').trim().slice(0, 8000);
      if (!texte) return repondre({ erreur: 'texte vide' });
      const fil = X.filCourant();
      if (!fil) return repondre({ erreur: 'aucun fil ouvert pour recevoir ce message' });
      const cle = `${c.pid}|${c.chemin}`;
      if (!accordes.has(cle)) {
        const nom = c.chemin.split('/').pop();
        const ok = await X.confirmer(`La page « ${nom} » veut envoyer ce message à Jacquard dans le fil :\n\n${texte.slice(0, 1200)}${texte.length > 1200 ? '…' : ''}\n\nSi tu acceptes, ses envois suivants passeront sans redemander jusqu’au rechargement de Jacquard.`, { ok: 'Envoyer', annuler: 'Refuser' });
        if (!ok) return repondre({ erreur: 'L’utilisateur a refusé l’envoi' });
        accordes.add(cle);
      }
      await X.envoyer(fil, `Depuis la page « ${c.chemin} » :\n\n${texte}`);
      return repondre({ resultat: { ok: true } });
    }
    repondre({ erreur: `demande inconnue : ${m.type}` });
  } catch (err) { repondre({ erreur: err.message || String(err) }); }
}

// Page dans le fil (01/12, « il faudrait pas avoir la sorte de barre pour monter et descendre à droite, c'est moche ; il
// faut que ça soit vraiment intégré dans le chat ») : le cadre prend la hauteur réelle de la page, sans barre interne.
// Seulement dans un message (.md-page) ; l'aperçu à côté garde son cadre fixe et son défilement. Plafond de sécurité :
// une page qui grandit avec son cadre (hauteur en vh) ne peut pas l'étirer sans fin.
export const HAUTEUR_MAX = 4000, HAUTEUR_MIN = 60;
const vuesH = new WeakMap();
function ajusterHauteur(iframe, h, source) {
  if (!iframe?.closest?.('.md-page')) return;
  h = Math.round(Number(h));
  if (!Number.isFinite(h) || h <= 0) return;
  // Page qui grandit avec son cadre : trois hausses de suite d'exactement l'écart du cadre → on s'arrête là.
  const v = vuesH.get(iframe) || { n: 0, der: 0 };
  const actuelle = iframe.getBoundingClientRect().height;
  if (h > actuelle && v.der && Math.abs((h - actuelle) - v.der) < 3) v.n++; else v.n = 0;
  v.der = h - actuelle; vuesH.set(iframe, v);
  if (v.n >= 3) return;
  const cible = Math.max(HAUTEUR_MIN, Math.min(HAUTEUR_MAX, h));
  iframe.style.height = cible + 'px';
  iframe.classList.add('md-page-auto');
  if (!iframe.dataset.integre) { iframe.dataset.integre = '1'; try { source.postMessage({ jacquardReponse: 1, id: 0, integre: true }, '*'); } catch {} }
}

// Le thème de Jacquard change (réglages, système) : les pages ouvertes suivent.
function diffuserTheme() {
  const t = theme();
  for (const f of document.querySelectorAll('iframe')) { if (cadreDe(f.contentWindow)) try { f.contentWindow.postMessage({ jacquardReponse: 1, id: 0, theme: t }, '*'); } catch {} }
}

/** ctx = { api, confirmer, envoyer(filId, texte), filCourant() } */
export function installerPont(ctx) {
  X = ctx;
  window.addEventListener('message', traiter);
  new MutationObserver(() => diffuserTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', diffuserTheme);
}

// ---------- Versions d'une page dans l'aperçu (« version n sur N ») ----------
export async function barreVersions(conteneur, pid, chemin, iframe) {
  if (!/\.html?$/i.test(chemin) || !conteneur || !iframe) return;
  let l; try { l = (await X.api(`/api/projects/${encodeURIComponent(pid)}/page-versions?chemin=${encodeURIComponent(chemin)}`)).versions || []; } catch { return; }
  if (l.length < 2) return;
  let i = l.length - 1;
  const b = document.createElement('div');
  b.className = 'ap-versions';
  const maj = () => {
    b.innerHTML = `<button type="button" class="icon-btn" data-v="-1" title="Version précédente" ${i === 0 ? 'disabled' : ''}>‹</button><span>Version ${i + 1} sur ${l.length}</span><button type="button" class="icon-btn" data-v="1" title="Version suivante" ${i === l.length - 1 ? 'disabled' : ''}>›</button>`;
    iframe.src = i === l.length - 1 ? `/api/projects/${encodeURIComponent(pid)}/brut?chemin=${encodeURIComponent(chemin)}&rendu=1` : `/api/projects/${encodeURIComponent(pid)}/page-version?chemin=${encodeURIComponent(chemin)}&v=${l[i].v}`;
  };
  b.onclick = e => { const d = Number(e.target.closest('[data-v]')?.dataset.v || 0); if (!d) return; i = Math.max(0, Math.min(l.length - 1, i + d)); maj(); };
  maj();
  conteneur.prepend(b);
}

// Page intégrée chargée : elle apparaît (avant, cadre transparent au lieu d'un rectangle blanc, 02/12).
document.addEventListener('load', e => { const f = e.target; if (f?.tagName === 'IFRAME' && f.classList.contains('md-page-f')) f.classList.add('charge'); }, true);
