// Nouvelles des sous-fils (01/12/2026, demande de l’utilisateur : « que les N+1 aient souvent un résumé de leurs N-1, j'ai
// l'impression qu'ils ne suivent pas »). À chaque tour d'un fil parent, Jacquard lui redonne en fin de message, pour les
// seuls sous-fils qui ont BOUGÉ depuis son dernier tour : leur état, le début de leur carnet (CARNET.md) et le début de
// leur dernière réponse. Les étapes du plan des sous-fils sont montrées ailleurs (plan du fil) : ici, ce qu'ils ont fait.
// Court par construction (6 sous-fils, ~2 000 caractères) : rien n'est redonné tant qu'un sous-fil n'a pas bougé.
import { existsSync, readFileSync } from 'node:fs';
import { cheminCarnet } from './carnet.mjs';

export const MAX_SOUS_FILS = 6;
export const MAX_CAR = 2000;
const net = s => String(s || '').replace(/```[\s\S]*?```/g, '[code]').replace(/\s+/g, ' ').trim();
const court = (s, n) => { const t = net(s); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** Extrait utile d'un carnet : la rubrique « État » si elle existe, sinon le début. */
export function etatDuCarnet(texte) {
  const t = String(texte || '');
  const m = t.match(/^#{1,3}\s*(?:É|E)tat[^\n]*\n([\s\S]*?)(?=\n#{1,3}\s|\s*$)/im);
  return court(m ? m[1] : t.replace(/^#[^\n]*\n/, ''), 260);
}

/**
 * Bloc pour le fil parent. depuis = date ISO du dernier tour du parent (seuls les sous-fils actifs depuis comptent).
 * running = Set des fils au travail. Rend '' si rien de neuf.
 */
export function blocSousFils({ db, projectDir, running = new Set() }, thread, { depuis = null } = {}) {
  if (!thread?.id) return '';
  let enfants = [];
  try {
    enfants = db.raw.prepare(`SELECT t.id, t.title, t.project_id, t.parent_thread_id, t.etat,
        (SELECT MAX(m.created_at) FROM messages m WHERE m.thread_id = t.id) AS activite
      FROM threads t WHERE t.parent_thread_id = ? AND t.archive = 0`).all(thread.id);
  } catch { return ''; }
  const frais = enfants.filter(e => e.activite && (!depuis || e.activite > depuis)).sort((a, b) => String(b.activite).localeCompare(String(a.activite)));
  if (!frais.length) return '';
  const lignes = [];
  for (const e of frais.slice(0, MAX_SOUS_FILS)) {
    const der = db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(e.id)?.content || '';
    let carnet = '';
    try { const f = cheminCarnet({ db, projectDir }, e); if (f && existsSync(f)) carnet = etatDuCarnet(readFileSync(f, 'utf8')); } catch {}
    const etat = running.has(e.id) ? 'travaille' : e.etat === 'arrete' ? 'arrêté' : e.etat ? e.etat : 'au repos (a répondu)';
    lignes.push(`- « ${court(e.title, 70)} » (fil ${e.id}) : ${etat}${carnet ? `\n  carnet : ${carnet}` : ''}${der ? `\n  dernière réponse : ${court(der, 240)}` : ''}`);
  }
  let txt = lignes.join('\n');
  if (txt.length > MAX_CAR) txt = `${txt.slice(0, MAX_CAR - 1)}…`;
  if (frais.length > MAX_SOUS_FILS) txt += `\n- … et ${frais.length - MAX_SOUS_FILS} autre(s) sous-fil(s) actif(s) : lister_fils pour la liste`;
  return `<nouvelles_des_sous_fils>\nCe que tes sous-fils ont fait depuis ton dernier tour (lire_fil pour le détail ; ne les relance pas s'ils travaillent) :\n${txt}\n</nouvelles_des_sous_fils>`;
}
