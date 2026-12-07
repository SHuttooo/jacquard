'use strict';
// Fichiers de la conversation = VRAIS fichiers (30/11, demande de l’utilisateur), côté appli de bureau :
//  - glisser une pastille vers le bureau, l'Explorateur, WhatsApp, Discord… (webContents.startDrag, glisser natif) ;
//  - « Copier le fichier » : le FICHIER (pas son nom) entre dans le presse-papiers Windows, pour Ctrl+V.
// Le fichier est d'abord téléchargé (route de lecture seule /api/projects/<id>/telecharger, avec la session de l'appli)
// dans un dossier temporaire du PC. La page ne donne JAMAIS un chemin du PC : seulement (projet, chemin relatif au
// projet), revalidés ici ; le chemin du fichier local est fabriqué ici, dans le dossier temporaire, et vérifié.
// Ce module n'importe pas Electron (testable avec Node seul : scripts/test-fichiers-glisser.mjs).
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const TAILLE_MAX = 500 * 1024 * 1024;
const VALIDITE_MS = 60 * 1000;          // un fichier préparé sert à un glisser pendant 1 minute, puis il est retéléchargé
const CONSERVATION_MS = 24 * 3600e3;    // les fichiers temporaires plus vieux que ça sont effacés
const SEGMENT_INTERDIT = /^(\.claude|\.git|\.ssh|\.gnupg|\.aws|_prive|brut|secrets?|node_modules|\.env.*)$/i;
const RESERVES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

// (projet, chemin) venus de la page → valeurs sûres, ou une erreur.
function valider(pid, rel) {
  if (typeof pid !== 'string' || !/^[\w-]{1,80}$/.test(pid)) throw new Error('projet invalide');
  if (typeof rel !== 'string' || !rel.trim() || rel.length > 400 || rel.includes('\0')) throw new Error('chemin invalide');
  const r = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (/^[a-z]:/i.test(r)) throw new Error('chemin invalide');
  const segs = r.split('/').filter(Boolean);
  if (!segs.length || segs.some(s => s === '..' || s === '.' || SEGMENT_INTERDIT.test(s))) throw new Error('chemin invalide');
  return { pid, rel: segs.join('/'), nom: segs[segs.length - 1] };
}

// Nom de fichier sûr sous Windows (caractères interdits, noms réservés, points/espaces finaux, longueur).
function nomSur(nom) {
  let n = String(nom || '').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_').replace(/[. ]+$/, '').trim();
  if (!n) n = 'fichier';
  if (RESERVES.test(n)) n = '_' + n;
  if (n.length > 150) { const e = path.extname(n).slice(0, 20); n = n.slice(0, 150 - e.length) + e; }
  return n;
}

const dedans = (dossier, p) => { const d = path.resolve(dossier), q = path.resolve(p); return q.startsWith(d + path.sep) && q !== d; };

// recuperer(url) : fetch de la session de l'appli (cookies) ; origin : adresse de Jacquard ; dossier : temporaire.
function creerGlisseur({ dossier, origin, recuperer, maintenant = Date.now }) {
  const prets = new Map(); // clé (projet|chemin) → { fichier, jusqua } ou { promesse }
  const url = (pid, rel) => `${origin}/api/projects/${encodeURIComponent(pid)}/telecharger?chemin=${encodeURIComponent(rel)}`;
  const cle = (pid, rel) => `${pid}|${rel}`;

  async function telecharger(pid, rel, nom) {
    const r = await recuperer(url(pid, rel));
    if (!r || !r.ok) throw new Error(`téléchargement impossible (HTTP ${r?.status ?? '?'})`);
    const taille = Number(r.headers?.get?.('content-length') || 0);
    if (taille > TAILLE_MAX) throw new Error('fichier trop gros');
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > TAILLE_MAX) throw new Error('fichier trop gros');
    const sous = crypto.createHash('sha256').update(cle(pid, rel)).digest('hex').slice(0, 12);
    const fichier = path.join(dossier, sous, nomSur(nom));
    if (!dedans(dossier, fichier)) throw new Error('chemin local refusé');
    fs.mkdirSync(path.dirname(fichier), { recursive: true });
    fs.writeFileSync(fichier, buf);
    return fichier;
  }

  // Prépare le fichier (appelé quand la souris arrive sur la pastille) ; réutilise un fichier récent.
  async function preparer(pid, rel) {
    const v = valider(pid, rel), k = cle(v.pid, v.rel), e = prets.get(k);
    if (e?.fichier && e.jusqua > maintenant() && fs.existsSync(e.fichier)) return e.fichier;
    if (e?.promesse) return e.promesse;
    const promesse = telecharger(v.pid, v.rel, v.nom).then(fichier => { prets.set(k, { fichier, jusqua: maintenant() + VALIDITE_MS }); return fichier; }, err => { prets.delete(k); throw err; });
    prets.set(k, { promesse });
    return promesse;
  }

  // Fichier déjà préparé, sans réseau (le glisser natif doit démarrer tout de suite) ; null sinon.
  function pret(pid, rel) {
    let v; try { v = valider(pid, rel); } catch { return null; }
    const e = prets.get(cle(v.pid, v.rel));
    return e?.fichier && e.jusqua > maintenant() && dedans(dossier, e.fichier) && fs.existsSync(e.fichier) ? e.fichier : null;
  }

  function purger() {
    try {
      for (const d of fs.readdirSync(dossier)) {
        const p = path.join(dossier, d);
        try { if (maintenant() - fs.statSync(p).mtimeMs > CONSERVATION_MS) fs.rmSync(p, { recursive: true, force: true }); } catch {}
      }
    } catch {}
    for (const [k, e] of prets) if (e.fichier && e.jusqua <= maintenant()) prets.delete(k);
  }
  return { preparer, pret, purger, url };
}

// Presse-papiers Windows : le FICHIER (liste de fichiers, comme un copier de l'Explorateur). Le chemin passe par une
// variable d'environnement, jamais dans le texte de la commande (aucune injection possible), sans fenêtre.
function commandeCopie(fichier) {
  return { exe: 'powershell.exe', env: { JACQUARD_FICHIER: fichier },
    args: ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', 'Set-Clipboard -LiteralPath $env:JACQUARD_FICHIER'] };
}
// lancer(exe, args, opts) → Promise<code> ; secours(fichier) : écriture directe du format FileNameW si PowerShell échoue.
async function copierFichier(fichier, dossier, { lancer, secours }) {
  if (!dedans(dossier, fichier) || !fs.existsSync(fichier)) throw new Error('fichier local introuvable');
  const c = commandeCopie(fichier);
  let code = -1;
  try { code = await lancer(c.exe, c.args, { env: { ...process.env, ...c.env }, windowsHide: true }); } catch {}
  if (code === 0) return 'powershell';
  if (secours) { secours(fichier); return 'filenamew'; }
  throw new Error('copie du fichier impossible');
}
// Format FileNameW du presse-papiers (chemin UTF-16, terminé par un nul) : collable dans l'Explorateur.
const bufferFileNameW = fichier => Buffer.from(fichier + '\0', 'utf16le');

module.exports = { valider, nomSur, creerGlisseur, commandeCopie, copierFichier, bufferFileNameW, dedans, TAILLE_MAX, VALIDITE_MS };
