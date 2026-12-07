// Images collées lisibles par tous les agents (#84). Une image collée (Ctrl+V, glisser, trombone) est rangée dans le projet
// (donnees/pieces-jointes/<fil>/…) et le message dit « [Pièces jointes, dans le dossier du projet : … Lis-les avec Read
// si besoin.] ». Claude la lit avec Read (il voit les images). Ici, pour les autres :
//  - Gemini (agy) : lecture de l'image permise par son outil natif read_file pour CES fichiers exactement (ses autres
//    lectures restent refusées), et jacquard-fichiers lire_fichier rend l'image elle-même (contenu MCP « image ») ;
//  - modèle local (LM Studio) : l'image part dans le message (format OpenAI image_url) si le modèle voit les images
//    (type « vlm » de LM Studio, ou vision: true dans fournisseurs.yaml) ; sinon une DESCRIPTION automatique par un modèle
//    qui voit (un modèle de vision de LM Studio d'abord, rien ne quitte la machine ; sinon Claude ou Gemini, jamais pour
//    un projet sensible ni un fil incognito), gardée à côté de l'image (<image>.description.txt) pour ne la faire qu'une fois.
import { existsSync, statSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute, dirname, extname } from 'node:path';

export const TYPES_IMAGE = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' };
export const IMAGE_MAX_OCTETS = 8 * 1024 * 1024;
export const typeImage = chemin => TYPES_IMAGE[extname(String(chemin || '')).toLowerCase()] || null;
const RX_PJ = /\[Pièces jointes, dans le dossier du projet : ([^\]]+?)\. Lis-les avec Read si besoin\.\]/g;

/** Chemins (relatifs au projet) des pièces jointes annoncées dans un texte de message. */
export function piecesAnnoncees(texte) {
  const out = [];
  for (const m of String(texte || '').matchAll(RX_PJ)) for (const c of m[1].split(/,\s*/)) if (c.trim()) out.push(c.trim());
  return out;
}

/** Images jointes d'un texte : [{ rel, abs, mime, taille }], seulement des fichiers image existants DANS une des bases. */
export function imagesJointes(texte, bases = []) {
  const out = [], vus = new Set();
  for (const rel of piecesAnnoncees(texte)) {
    const mime = typeImage(rel);
    if (!mime || isAbsolute(rel) || /(^|[\\/])\.\.([\\/]|$)/.test(rel)) continue;
    for (const base of bases.filter(Boolean)) {
      let abs, rb; try { abs = realpathSync(resolve(base, rel)); rb = realpathSync(base); } catch { continue; }
      const r = relative(rb, abs);
      if (r.startsWith('..') || isAbsolute(r)) continue;
      let st; try { st = statSync(abs); } catch { continue; }
      if (!st.isFile() || st.size > IMAGE_MAX_OCTETS || vus.has(abs)) break;
      vus.add(abs); out.push({ rel, abs, mime, taille: st.size }); break;
    }
  }
  return out;
}

export const dataUrl = img => `data:${img.mime};base64,${readFileSync(img.abs).toString('base64')}`;
export const fichierDescription = abs => `${abs}.description.txt`;

/**
 * Historique pour un modèle compatible OpenAI : les messages « user » qui annoncent des images reçoivent soit les images
 * (vision), soit leur description. Les images les plus récentes d'abord, au plus maxImages en tout. Ne modifie pas
 * l'historique reçu. decrire(img) → Promise<{ texte, par }> | null.
 */
export async function historiqueAvecImages(history, { bases = [], vision = false, decrire = null, maxImages = 4 } = {}) {
  const h = (history || []).map(m => ({ ...m }));
  let reste = maxImages;
  for (let i = h.length - 1; i >= 0 && reste > 0; i--) {
    const m = h[i];
    if (m.role !== 'user' || typeof m.content !== 'string') continue;
    const imgs = imagesJointes(m.content, bases).slice(0, reste);
    if (!imgs.length) continue;
    reste -= imgs.length;
    if (vision) {
      h[i] = { ...m, content: [{ type: 'text', text: `${m.content}\n\n[Images jointes ci-dessous : ${imgs.map(x => x.rel).join(', ')}.]` }, ...imgs.map(x => ({ type: 'image_url', image_url: { url: dataUrl(x) } }))] };
      continue;
    }
    const notes = [];
    for (const img of imgs) {
      let d = null;
      try { d = lireDescription(img.abs); } catch {}
      if (!d && decrire) { try { d = await decrire(img); if (d?.texte) ecrireDescription(img.abs, d); } catch (e) { d = { erreur: e.message }; } }
      notes.push(d?.texte ? `[Image ${img.rel} : ce modèle ne voit pas les images ; description automatique par ${d.par || 'un modèle qui voit'} : ${d.texte.trim()}]`
        : `[Image ${img.rel} : ce modèle ne voit pas les images et aucune description automatique n'a pu être faite${d?.erreur ? ` (${String(d.erreur).slice(0, 160)})` : ''} : dis-le à l’utilisateur ou passe le travail à un modèle qui voit (Claude, Gemini).]`);
    }
    h[i] = { ...m, content: `${m.content}\n\n${notes.join('\n')}` };
  }
  return h;
}

function lireDescription(abs) {
  const f = fichierDescription(abs);
  if (!existsSync(f) || statSync(f).mtimeMs < statSync(abs).mtimeMs) return null;
  const t = readFileSync(f, 'utf8'); const m = t.match(/^par: (.*)\n\n([\s\S]*)$/);
  return m ? { par: m[1], texte: m[2] } : { texte: t };
}
function ecrireDescription(abs, d) { try { writeFileSync(fichierDescription(abs), `par: ${d.par || 'modèle'}\n\n${d.texte}`); } catch {} }

const CONSIGNE = 'Décris précisément cette image pour quelqu\'un qui ne la voit pas : recopie mot pour mot tout le texte visible (code, messages d\'erreur, chiffres), puis les éléments, la mise en page et ce qui semble important. Réponds seulement par la description, en français.';

/** Description par un modèle de vision servi par le même serveur local (LM Studio) : rien ne quitte la machine. */
export function descripteurLocal({ base, modele, fetchFn = fetch, delaiMs = 180000 }) {
  return async img => {
    const r = await fetchFn(`${base.replace(/\/$/, '')}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(delaiMs),
      body: JSON.stringify({ model: modele, stream: false, messages: [{ role: 'user', content: [{ type: 'text', text: CONSIGNE }, { type: 'image_url', image_url: { url: dataUrl(img) } }] }] }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const t = String(j.choices?.[0]?.message?.content || '').trim();
    if (!t) throw new Error('description vide');
    return { texte: t.slice(0, 6000), par: `${modele} (local)` };
  };
}

/**
 * Description par un abonnement qui voit (Claude : Read lit les images ; Gemini : read_file), à la demande. providers :
 * fournisseurs dans l'ordre de préférence ({ type, nom, chat }). Jamais appelé pour un projet sensible ni un fil incognito
 * (le runner ne le donne pas).
 */
export function descripteurAbonnement(providers = [], { delaiMs = 240000 } = {}) {
  const voient = providers.filter(p => p && ['claude-cli', 'agy-cli'].includes(p.type) && p.actif !== false);
  if (!voient.length) return null;
  // consigne : question précise à la place de la simple description (contrôle visuel d'un rendu, regarderPourAgent).
  return async (img, consigne = CONSIGNE) => {
    let derniere = null;
    for (const p of voient) {
      try {
        const dir = dirname(img.abs);
        const prompt = `${consigne}\nL'image est le fichier ${img.abs} : ouvre-le avec ton outil de lecture de fichier (${p.type === 'claude-cli' ? 'Read' : 'read_file'}).`;
        const agent = p.type === 'claude-cli' ? { tools: ['Read'], ephemeral: true, maxTurns: 4, effort: 'low', addDirs: [dir] } : { effort: 'low' };
        let txt = '';
        for await (const ev of p.chat({ prompt, history: [{ role: 'user', content: prompt }], systemPrompt: 'Tu décris des images pour un autre modèle qui ne les voit pas. Tu ne modifies rien.', cwd: dir, signal: AbortSignal.timeout(delaiMs), agent })) {
          if (ev.type === 'text') txt += ev.text;
        }
        if (txt.trim()) return { texte: txt.trim().slice(0, 6000), par: String(p.nom || p.type) };
      } catch (e) { derniere = e; }
    }
    throw derniere || new Error('aucune description');
  };
}

/** Pour agy : chemins absolus des images jointes au texte du tour (lecture permise par read_file pour elles seules). */
export function imagesPourAgy(texte, bases) {
  return imagesJointes(texte, bases).map(x => x.abs);
}
export const noteImagesAgy = abs => abs.length ? `\n\n[Images jointes par l’utilisateur : ouvre-les avec ton outil read_file (il voit les images) ; si read_file est refusé, lis-les avec lire_fichier de jacquard-fichiers (Claude les regarde et te les décrit ; question = ce qu'il faut vérifier) : ${abs.join(' ; ')}.]` : '';

// Contrôle visuel pour un agent qui ne voit pas les images (01/12 nuit, essai de 00h31 : le simulateur DCA et le château
// d'eau faits par Gemini, « NON VÉRIFIÉ : planche PNG jamais regardée », Gemini n'arrive pas à ouvrir les captures). Quand
// l'agent du fil n'est pas Claude, convertir_document fait regarder la planche par Claude (abonnement, Read) et rend son
// avis à l'agent : la vérification visuelle bascule seule sur un modèle qui voit. Jamais pour un projet sensible ni un fil
// incognito (l'image partirait chez un abonnement).
export const CONSIGNE_REGARD = "Tu contrôles le RENDU d'un fichier produit par un autre agent, qui ne voit pas les images. Regarde l'image (planche de captures ou page rendue) et réponds en français, court et concret :\n1. Ce qu'on voit (titre, éléments principaux, chiffres lisibles).\n2. Défauts visibles : texte illisible ou qui manque de contraste (thème clair ET sombre), éléments qui débordent, se chevauchent ou sont coupés, zone vide, page incomplète, graphique ou animation absente, mise en page cassée sur téléphone.\n3. Verdict sur la première ligne de ta réponse : « RENDU OK » ou « RENDU À CORRIGER : <liste> ».";
export function agentVoitImages(typeFournisseur) { return typeFournisseur === 'claude-cli'; }
/** Fait regarder une image par Claude pour un agent qui ne voit pas. → { par, texte } ou { erreur }. */
export async function regarderPourAgent(abs, { providers = [], consigne = '', delaiMs = 240000 } = {}) {
  const claude = providers.filter(p => p?.type === 'claude-cli');
  const d = descripteurAbonnement(claude, { delaiMs });
  if (!d) return { erreur: 'aucun abonnement Claude disponible pour regarder l’image' };
  try { const r = await d({ abs }, `${CONSIGNE_REGARD}${consigne ? `\nCe qui était demandé : ${String(consigne).slice(0, 1500)}` : ''}`); return { par: r.par, texte: r.texte.slice(0, 3000) }; }
  catch (e) { return { erreur: e.message || String(e) }; }
}
