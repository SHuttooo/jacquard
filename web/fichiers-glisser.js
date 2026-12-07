// Les fichiers affichés dans les conversations se comportent comme de VRAIS fichiers (30/11, demande de l’utilisateur :
// « sélectionner et déplacer comme un fichier que je récupère dans un dossier, pour le coller sur WhatsApp, Discord »).
//  - Une pastille de fichier (pièce jointe, fichier créé par un agent, livrable) ne sélectionne plus de texte (CSS) ;
//  - navigateur de bureau (Chrome, Edge) : la glisser vers le bureau, l'Explorateur ou une appli = un vrai fichier
//    (dataTransfer « DownloadURL » vers /api/projects/<id>/telecharger, lecture seule) + text/uri-list ;
//  - appli de bureau : glisser natif (webContents.startDrag, après téléchargement dans un dossier temporaire du PC) et
//    « Copier le fichier » (le fichier lui-même dans le presse-papiers Windows) via window.jacquardDesktop ;
//  - téléphone : appui long = menu (Partager avec le fichier, Télécharger, Copier le nom), sans sélection de texte.
// Les entrées du menu sont assemblées ici et affichées par menu-contextuel.js (clic droit / appui long).

// Pastilles qu'on peut glisser ; FICHIERS ajoute les chemins cliquables dans le texte (menu seulement, jamais glissés :
// ils font partie d'une phrase qu'on doit pouvoir sélectionner).
export const PASTILLES = '.fcard[data-preview], .tl-f[data-preview], .envoi-pj, .m-pj-img[data-preview]';
export const FICHIERS = PASTILLES + ', a[data-fichier]';

let X = null;
const TYPES = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', json: 'application/json', md: 'text/markdown', txt: 'text/plain', csv: 'text/csv',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', zip: 'application/zip' };
export const typeDe = nom => TYPES[String(nom).split('.').pop().toLowerCase()] || 'application/octet-stream';
export const urlTelechargement = (pid, rel) => `/api/projects/${encodeURIComponent(pid)}/telecharger?chemin=${encodeURIComponent(rel)}`;
// Glisser une pastille VERS la zone de saisie (30/11) : ce doit être une pièce jointe, jamais l'adresse en texte. Le
// glisser du navigateur ne transporte qu'une adresse (DownloadURL et text/uri-list, sans fichier) ; seul le glisser
// natif de l'appli, quand le fichier est déjà préparé, apporte un vrai fichier. La saisie reconnaît donc le type dédié
// posé au dragstart, puis toute adresse interne d'un fichier de projet (telecharger ou brut, déposée ou collée).
export const MIME_FICHIER = 'application/x-jacquard-fichier';
// Texte (adresse seule, absolue ou relative) → { pid, rel, nom } si c'est un fichier de projet de CE Jacquard ; sinon null.
export function fichierInterne(texte, origine = location.origin) {
  const lignes = String(texte || '').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  if (lignes.length !== 1 || /\s/.test(lignes[0])) return null;
  let u; try { u = new URL(lignes[0], origine); } catch { return null; }
  if (u.origin !== new URL(origine).origin) return null;
  const m = u.pathname.match(/^\/api\/projects\/([\w-]+)\/(telecharger|brut)$/);
  const rel = (u.searchParams.get('chemin') || '').replace(/^\.?\/+/, '');
  if (!m || !rel || rel.split('/').includes('..')) return null;
  return { pid: decodeURIComponent(m[1]), rel, nom: rel.split('/').pop() };
}
// dataTransfer d'un dépôt → fichier de projet glissé depuis Jacquard, ou null.
export function fichierDuTransfert(dt, origine = location.origin) {
  if (!dt) return null;
  try { const j = JSON.parse(dt.getData(MIME_FICHIER) || 'null'); if (j?.pid && j?.rel) return { pid: String(j.pid), rel: String(j.rel), nom: String(j.rel).split('/').pop() }; } catch {}
  return fichierInterne(dt.getData('text/uri-list'), origine) || fichierInterne(dt.getData('text/plain'), origine);
}
// Nom donné à « DownloadURL » (type:nom:url) : sans « : » ni séparateur de dossier.
export const nomPourGlisser = nom => String(nom).replace(/[:\\/<>"|?*\u0000-\u001f]/g, '_');

// Pastille → { pid, rel, nom } (projet de la page ; les pièces jointes d'un envoi ont leur projet propre).
export function cibleDe(el) {
  const p = el?.closest?.(FICHIERS); if (!p) return null;
  let pid = X?.S?.pid, rel = null;
  if (p.dataset.preview) rel = p.dataset.preview;
  else if (p.dataset.fichier) rel = p.dataset.fichier.replace(/^\.\//, '');
  else { const b = p.querySelector('[data-preview-pj]'); if (b) { const [a, r] = b.dataset.previewPj.split('|'); pid = a; rel = r; } }
  if (!pid || !rel) return null;
  return { pid, rel, nom: rel.split('/').pop() };
}

const natif = () => typeof window.jacquardDesktop?.glisserFichier === 'function';
const tactile = () => matchMedia('(pointer: coarse)').matches && !matchMedia('(hover: hover)').matches;

// ---------- Appli de bureau : fichier préparé à l'arrivée de la souris, glisser natif ensuite ----------
const prepares = new Map(); // clé → { ok | en_cours, t }
const cle = c => c.pid + '|' + c.rel;
function preparer(c) {
  if (!natif() || typeof window.jacquardDesktop.preparerFichier !== 'function') return;
  const k = cle(c), e = prepares.get(k);
  if (e && (e.en_cours || Date.now() - e.t < 50000)) return;
  prepares.set(k, { en_cours: true, t: Date.now() });
  window.jacquardDesktop.preparerFichier(c.pid, c.rel).then(() => prepares.set(k, { ok: true, t: Date.now() }), () => prepares.delete(k));
}
const pret = c => { const e = prepares.get(cle(c)); return !!e?.ok && Date.now() - e.t < 50000; };

export function installerFichiersGlisser(deps) {
  if (X) return;
  X = deps;
  let dwell = null;
  // La pastille devient glissable quand la souris arrive dessus (jamais au doigt : l'appui long y ouvre un menu).
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const p = e.target?.closest?.(PASTILLES); if (!p) return;
    if (p.getAttribute('draggable') !== 'true') p.setAttribute('draggable', 'true');
    clearTimeout(dwell);
    const c = cibleDe(p);
    if (c && natif()) dwell = setTimeout(() => preparer(c), 200);
  }, true);
  document.addEventListener('pointerout', e => { if (e.target?.closest?.(PASTILLES)) clearTimeout(dwell); }, true);
  document.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') return; const c = cibleDe(e.target?.closest?.(PASTILLES)); if (c) preparer(c); }, true);

  document.addEventListener('dragstart', e => {
    const p = e.target?.closest?.(PASTILLES); if (!p) return;
    const c = cibleDe(p); if (!c) return;
    // Appli de bureau : glisser natif (le vrai fichier) si le fichier est déjà là ; sinon repli sur le glisser du navigateur.
    if (natif() && pret(c)) { e.preventDefault(); window.jacquardDesktop.glisserFichier(c.pid, c.rel); return; }
    const dt = e.dataTransfer; if (!dt) return;
    const url = location.origin + urlTelechargement(c.pid, c.rel);
    dt.effectAllowed = 'copy';
    dt.setData('DownloadURL', `${typeDe(c.nom)}:${nomPourGlisser(c.nom)}:${url}`);
    dt.setData('text/uri-list', url);
    dt.setData(MIME_FICHIER, JSON.stringify({ pid: c.pid, rel: c.rel }));
  }, true);
}

// ---------- Menu (clic droit, appui long) ----------
function telecharger(c) {
  const a = document.createElement('a');
  a.href = urlTelechargement(c.pid, c.rel); a.download = c.nom; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
}
async function partager(c) {
  const url = location.origin + urlTelechargement(c.pid, c.rel);
  try {
    const r = await fetch(urlTelechargement(c.pid, c.rel));
    if (!r.ok) throw new Error('lecture impossible');
    const f = new File([await r.blob()], c.nom, { type: typeDe(c.nom) });
    if (navigator.canShare?.({ files: [f] })) { await navigator.share({ files: [f], title: c.nom }); return; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.share({ title: c.nom, url }); } catch (e) { if (e?.name !== 'AbortError') X.toast('Partage impossible ici : télécharge le fichier', 'bad'); }
}
async function copierImage(c) {
  const r = await fetch(urlTelechargement(c.pid, c.rel));
  if (!r.ok) throw new Error('lecture impossible');
  const b = await r.blob();
  let png = b;
  if (b.type !== 'image/png') { const bmp = await createImageBitmap(b); const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height; cv.getContext('2d').drawImage(bmp, 0, 0); png = await new Promise(ok => cv.toBlob(ok, 'image/png')); }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

export function entreesFichier(el, { copier, ouvrir }) {
  const c = cibleDe(el); if (!c) return [];
  const out = [];
  if (ouvrir && !el.matches('a[data-fichier]')) out.push({ t: 'Ouvrir l’aperçu', i: 'ouvrir', f: ouvrir });
  const mobile = tactile() || /Android|iPhone|iPad/i.test(navigator.userAgent);
  if (mobile && navigator.share) out.push({ t: 'Partager…', i: 'lien', f: () => partager(c) });
  out.push({ t: 'Télécharger', i: 'recharger', f: () => telecharger(c) });
  if (typeof window.jacquardDesktop?.copierFichier === 'function') out.push({ t: 'Copier le fichier', i: 'copier', f: async () => { await window.jacquardDesktop.copierFichier(c.pid, c.rel); X.toast('Fichier copié : colle-le avec Ctrl+V (WhatsApp, Discord, Explorateur…)'); } });
  else if (/\.(png|jpe?g|gif|webp|bmp)$/i.test(c.nom) && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') out.push({ t: 'Copier l’image', i: 'image', f: async () => { await copierImage(c); X.toast('Image copiée'); } });
  out.push({ t: 'Copier le nom', i: 'copier', f: () => copier(c.nom, 'Nom copié') });
  return out;
}
