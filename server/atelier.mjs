// Client de l'atelier « documents » (conteneur séparé, deploy/atelier : Pandoc, Typst, LibreOffice sans écran,
// MarkItDown), joint sur le réseau interne nas_bac. Octets envoyés, octets reçus : l'atelier ne voit aucun dossier.
// Indisponible (PC, conteneur arrêté) : les appelants retombent sur les convertisseurs Node de Jacquard (bureautique.mjs).
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, basename, resolve, relative, isAbsolute } from 'node:path';
import { ecrireZip } from './bureautique-zip.mjs';

export const URL_ATELIER = () => (process.env.JACQUARD_ATELIER_URL || 'http://atelier-documents:7800').replace(/\/+$/, '');
let etat = { ok: null, vu: 0, outils: null };

export async function santeAtelier({ forcer = false } = {}) {
  if (!forcer && Date.now() - etat.vu < 60000 && etat.ok != null) return etat;
  try {
    const r = await fetch(`${URL_ATELIER()}/sante`, { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    etat = { ok: !!j.ok, vu: Date.now(), outils: j.outils || null };
  } catch (e) { etat = { ok: false, vu: Date.now(), outils: null, erreur: e.message }; }
  return etat;
}

async function appel(chemin, params, corps, { delai = 200 } = {}) {
  const q = new URLSearchParams(params).toString();
  let r;
  try { r = await fetch(`${URL_ATELIER()}${chemin}?${q}`, { method: 'POST', body: corps, headers: { 'content-type': 'application/octet-stream' }, signal: AbortSignal.timeout(delai * 1000) }); }
  catch (e) { etat = { ok: false, vu: Date.now(), outils: null, erreur: e.message }; throw new Error(`atelier injoignable (${e.message})`); }
  const b = Buffer.from(await r.arrayBuffer());
  if (!r.ok) { let m = b.toString('utf8'); try { m = JSON.parse(m).erreur || m; } catch {} throw new Error(`atelier : ${String(m).slice(0, 600)}`); }
  return { donnees: b, outil: r.headers.get('x-outil') || '', pages: Number(r.headers.get('x-pages')) || null };
}

// Un Markdown et les images locales qu'il cite (dans les dossiers autorisés seulement) → zip pour Pandoc.
export function paquetMarkdown(chemin, texte, racines) {
  const dossier = dirname(chemin), fichiers = [], pris = new Set();
  const inclure = src => {
    if (/^(https?:|data:|file:|\/)/i.test(src)) return false; // aucune ressource externe
    const p = resolve(dossier, decodeURIComponent(src));
    if (!racines.some(r => { const x = relative(r, p); return x && !x.startsWith('..') && !isAbsolute(x); })) return false;
    const rel = relative(dossier, p).split('\\').join('/'); if (rel.startsWith('..')) return false;
    if (pris.has(rel)) return true;
    try { if (existsSync(p) && statSync(p).size < 15e6) { fichiers.push({ nom: rel, donnees: readFileSync(p) }); pris.add(rel); return true; } } catch {}
    return false;
  };
  // Image absente, hors du dossier ou distante : remplacée par sa légende (Pandoc et Typst ne vont rien chercher).
  const t = String(texte).replace(/!\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (m, alt, src) => (inclure(src) ? m : `*[image${alt ? ` : ${alt}` : ''}]*`));
  fichiers.unshift({ nom: basename(chemin), donnees: t });
  return ecrireZip(fichiers);
}

export const convertirAtelier = (donnees, de, vers, { principal = null, langue = 'fr-FR' } = {}) => appel('/convertir', { de, vers, ...(principal ? { principal } : {}), langue }, donnees);
export const relireAtelier = async (donnees, de) => (await appel('/relire', { de }, donnees)).donnees.toString('utf8');
export const apercuAtelier = (donnees, de, page = 1, dpi = 80) => appel('/apercu', { de, page: String(page), dpi: String(dpi) }, donnees, { delai: 200 });
