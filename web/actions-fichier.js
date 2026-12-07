// « Où est ce fichier ? » (04/12/2026, demande de l’utilisateur : « pouvoir cliquer sur le lien pour ouvrir dans l'explorateur
// de fichiers Jacquard ou Windows », et le menu « … » de l'aperçu qui ne faisait rien). Un seul jeu d'actions, le même
// partout : menu « … » de l'aperçu, clic sur le dossier gris d'un fichier cité, clic droit sur un fichier ou un chemin.
//  - Ouvrir dans l'explorateur Jacquard : module Fichiers (NAS + PC), dossier ouvert, fichier sélectionné ;
//  - Montrer dans l'Explorateur Windows (« le gestionnaire de fichiers » sous Linux) : par l'appli Jacquard du PC, dossier
//    ouvert sur le PC avec le fichier sélectionné ; rien n'est lancé ;
//  - Ouvrir avec l'appli du PC : l'appli par défaut (Word, lecteur PDF…), jamais un programme ;
//  - Copier le chemin : écrit pour le PC (\\nas\… sous Windows, /mnt/nas/… sous Linux), pas « donnees/… ».
// Le chemin peut être relatif au projet (donnees/…), complet (NAS, Windows, Linux) : le serveur le comprend
// (/api/fichiers/resoudre, server/explorateur.mjs).
import { ouvrirChemin } from '/fichiers.js';

let X = null; // { api, toast }
let pcInfo = null, pcT = 0;
export function installerActionsFichier(deps) { X = deps; setTimeout(() => pc().catch(() => {}), 3000); }

// État du PC (appli connectée, Windows ou Linux), gardé 30 s ; sans demander la liste de ses dossiers (rapide).
async function pc() {
  if (pcInfo && Date.now() - pcT < 30000) return pcInfo;
  const r = await X.api('/api/fichiers/lieux?pc=0').catch(() => null);
  pcInfo = r?.pc || { associe: false }; pcT = Date.now();
  return pcInfo;
}
export const nomExplorateurPC = os => (os === 'linux' ? 'le gestionnaire de fichiers du PC' : 'l’Explorateur Windows');

async function resoudre(chemin, pid) {
  const r = await X.api(`/api/fichiers/resoudre?chemin=${encodeURIComponent(chemin)}${pid ? `&pid=${encodeURIComponent(pid)}` : ''}`).catch(e => ({ erreur: e.message }));
  if (r.erreur) throw new Error(`${r.erreur} : ${chemin}`);
  return r;
}
export async function montrerSurPC(chemin, pid, { ouvrir = false } = {}) {
  const r = await resoudre(chemin, pid);
  const o = await X.api('/api/fichiers/ouvrir-pc', { method: 'POST', body: { lieu: r.lieu, chemin: r.chemin, montrer: !ouvrir } });
  const p = await pc();
  X.toast(ouvrir ? `Ouvert sur le PC : ${String(o.ouvert).split(/[\\/]/).pop()}` : o.montre ? `Montré dans ${nomExplorateurPC(p.os)}` : `Dossier ouvert dans ${nomExplorateurPC(p.os)}`);
}
export async function cheminPourPC(chemin, pid) {
  const r = await resoudre(chemin, pid);
  if (r.lieu === 'pc') return r.chemin;
  const i = await X.api(`/api/fichiers/info?lieu=${encodeURIComponent(r.lieu)}&chemin=${encodeURIComponent(r.chemin)}`).catch(() => null);
  const p = await pc(), c = i?.chemins_pc || {};
  return c[p.os === 'linux' ? 'linux' : 'windows'] || c.windows || c.linux || chemin;
}
async function copier(texte) {
  try { await navigator.clipboard.writeText(texte); X.toast(`Chemin copié : ${texte}`); }
  catch { X.toast(texte); }
}

/**
 * Entrées de menu (format de web/menu-contextuel.js) pour un fichier ou un dossier.
 * c = { chemin, pid, dossier: bool, apercu: () => …, telecharger: url }. Synchrone (clic droit) : l'état du PC vient du
 * dernier relevé (30 s).
 */
export function entreesOu(c) {
  if (!pcInfo || Date.now() - pcT > 30000) pc().catch(() => {}); // menu tout de suite ; l'état du PC se met à jour pour la fois suivante
  const p = pcInfo || {};
  const connu = !!pcInfo, pret = !connu || (p.en_ligne && p.capable);
  const horsPC = !connu ? '' : !p.associe ? 'aucun PC associé' : !p.en_ligne ? 'PC éteint ou appli Jacquard fermée' : !p.capable ? 'mets à jour l’appli Jacquard du PC' : '';
  const mobile = matchMedia('(max-width: 760px)').matches;
  const out = [];
  if (c.apercu) out.push({ t: 'Aperçu', i: 'ouvrir', f: c.apercu });
  out.push({ t: 'Ouvrir dans l’explorateur Jacquard', i: 'dossier', f: () => ouvrirChemin(X.api, c.chemin, c.pid, X.toast) });
  if (!mobile || pret) {
    out.push({ t: `Montrer dans ${p.os === 'linux' ? 'le gestionnaire de fichiers' : 'l’Explorateur Windows'}${horsPC ? ` (${horsPC})` : ''}`, i: 'dossier', off: !pret, f: () => montrerSurPC(c.chemin, c.pid) });
    if (!c.dossier) out.push({ t: `Ouvrir avec l’appli du PC${horsPC ? ` (${horsPC})` : ''}`, i: 'ouvrir', off: !pret, f: () => montrerSurPC(c.chemin, c.pid, { ouvrir: true }) });
  }
  if (c.telecharger) out.push({ t: 'Télécharger', i: 'recharger', f: () => { const a = document.createElement('a'); a.href = c.telecharger; a.download = String(c.chemin).split(/[\\/]/).pop(); document.body.append(a); a.click(); a.remove(); } });
  out.push({ t: 'Copier le chemin', i: 'copier', f: async () => copier(await cheminPourPC(c.chemin, c.pid).catch(() => c.chemin)) });
  return out;
}
