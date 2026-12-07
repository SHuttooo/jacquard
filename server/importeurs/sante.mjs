// Santé de l'archive des conversations : dernière capture par source et par machine, retard, erreurs, titres manquants.
// Écrit Brut/logs/archives/sante-AAAA-MM-JJ.json (un fichier par jour, jamais réécrit un autre jour) et dit quelles
// sources méritent une alerte (active ces 30 derniers jours, mais rien capté depuis plus de 48 h).
import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { chargerIndex } from './moteur.mjs';
import { rangTitre } from './titres.mjs';

const H = 3600e3;

// Fin d'un gros fichier jsonl (les dernières lignes suffisent).
function dernieresLignes(f, octets = 2e6) {
  if (!existsSync(f)) return [];
  const t = statSync(f).size, debut = Math.max(0, t - octets);
  const fd = openSync(f, 'r');
  try {
    const b = Buffer.alloc(t - debut); readSync(fd, b, 0, b.length, debut);
    const l = b.toString('utf8').split('\n'); if (debut > 0) l.shift();
    return l.filter(Boolean).map(x => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
  } finally { closeSync(fd); }
}

export function bilanSante(brut, { maintenant = new Date(), seuilH = 48, actifJours = 30 } = {}) {
  const CONV = join(brut, 'conversations');
  const idx = chargerIndex(CONV);
  const captures = dernieresLignes(join(brut, 'logs', 'archives', 'captures.jsonl'));
  const sources = {};
  // Par dossier de l'index : dernier message archivé, conversations, titres faibles.
  for (const x of idx.conversations.values()) {
    const s = sources[x.dossier] ||= { dossier: x.dossier, conversations: 0, dernier_message: null, titres: { faibles: 0, heuristiques: 0, vrais: 0, modele_local: 0 }, sans_projet: 0 };
    s.conversations++;
    if (x.fin && (!s.dernier_message || x.fin > s.dernier_message)) s.dernier_message = x.fin;
    const r = rangTitre(x.titre_origine || 'premier-message');
    if (!x.titre_origine || r < rangTitre('heuristique')) s.titres.faibles++;
    else if (x.titre_origine === 'heuristique') s.titres.heuristiques++;
    else if (x.titre_origine === 'modele-local') s.titres.modele_local++;
    else s.titres.vrais++;
    if (!x.projet && /^claude-code|^codex/.test(x.dossier)) s.sans_projet++;
  }
  // Captures : dernière par (machine, source), erreurs des dernières 24 h.
  const dossierCapture = c => c.source === 'claude-code' ? `claude-code/${c.machine}` : (c.machine && c.machine !== 'pc' && c.machine !== 'nas' ? `${c.source}/${c.machine}` : c.source);
  for (const c of captures) {
    const d = dossierCapture(c);
    const s = sources[d] ||= { dossier: d, conversations: 0, dernier_message: null, titres: { faibles: 0, heuristiques: 0, vrais: 0, modele_local: 0 } };
    s.machine = c.machine;
    if (c.statut !== 'erreur') s.derniere_capture = c.at;
    s.derniere_tentative = c.at;
    if (c.derniere_activite && (!s.derniere_activite_source || c.derniere_activite > s.derniere_activite_source)) s.derniere_activite_source = c.derniere_activite;
    if (maintenant - Date.parse(c.at) < seuilH * H) { s.recentes = (s.recentes || 0) + 1; s.fichiers_changes_recents = (s.fichiers_changes_recents || 0) + (c.fichiers_changes || 0); s.messages_recents = (s.messages_recents || 0) + (c.messages_nouveaux || 0); }
    if (c.statut === 'erreur' && maintenant - Date.parse(c.at) < 24 * H) { s.erreurs_24h = (s.erreurs_24h || 0) + 1; s.derniere_erreur = c.erreur || 'erreur'; }
  }
  const alertes = [];
  for (const s of Object.values(sources)) {
    const ref = s.derniere_capture || null;
    s.retard_h = ref ? Math.round((maintenant - Date.parse(ref)) / H) : null;
    const actif = s.dernier_message && maintenant - Date.parse(s.dernier_message) < actifJours * 86400e3;
    s.active = !!actif;
    if (!actif) continue;
    // Sources lues à la main (exports) : pas de capture automatique attendue.
    if (['chatgpt', 'claude-ai', 'gemini', 'discord'].includes(s.dossier)) continue;
    if (!ref) { if (maintenant - Date.parse(s.dernier_message) > seuilH * H) alertes.push({ dossier: s.dossier, raison: `aucune capture automatique enregistrée ; dernier message archivé le ${s.dernier_message.slice(0, 16).replace('T', ' ')}` }); continue; }
    if (s.retard_h > seuilH) alertes.push({ dossier: s.dossier, raison: `pas de capture depuis ${s.retard_h} h (la synchro${s.machine ? ` de « ${s.machine} »` : ''} ne tourne plus ?)` });
    // Fichiers qui changent sans qu'aucun message ne soit lu pendant 48 h : format de la source changé ?
    else if ((s.recentes || 0) >= 3 && s.fichiers_changes_recents > 0 && !s.messages_recents && maintenant - Date.parse(s.dernier_message) > seuilH * H)
      alertes.push({ dossier: s.dossier, raison: `${s.fichiers_changes_recents} fichier(s) de la source ont changé en ${seuilH} h mais aucun message n'a été lu (format changé ?) ; dernier message archivé le ${s.dernier_message.slice(0, 16).replace('T', ' ')}` });
    if (s.erreurs_24h) alertes.push({ dossier: s.dossier, raison: `${s.erreurs_24h} capture(s) en erreur en 24 h : ${String(s.derniere_erreur).slice(0, 160)}` });
  }
  const total = Object.values(sources).reduce((a, s) => ({ conversations: a.conversations + s.conversations, faibles: a.faibles + s.titres.faibles }), { conversations: 0, faibles: 0 });
  return { genere_le: maintenant.toISOString(), seuil_h: seuilH, total, sources: Object.values(sources).sort((a, b) => a.dossier.localeCompare(b.dossier)), alertes };
}

export function ecrireSante(brut, bilan, jour) {
  const D = join(brut, 'logs', 'archives');
  mkdirSync(D, { recursive: true });
  const f = join(D, `sante-${jour}.json`);
  writeFileSync(f, JSON.stringify(bilan, null, 1), 'utf8');
  return f;
}

// Conversations à extraire (routine de nuit) : toutes celles qui n'ont pas encore été lues, ou qui ont reçu des messages
// depuis leur dernière lecture. Jamais selon la date de mise à jour de l'index (un simple changement de titre ne compte
// pas). Exclues : doublons, sessions sans message de l’utilisateur, lancées par Jacquard, bancs, sous-agents, « invites tapées »
// (copie des messages des sessions) ; et les fils déjà traités ailleurs (exclus : chemins de fils), sauf si leur dernier
// message est postérieur à saufApres. dejaVues : { "dossier|id": nb_messages lus }. Les plus riches en messages de
// l’utilisateur d'abord, plafond par nuit.
export function conversationsAExtraire(brut, { plafond = 15, dejaVues = {}, exclus = new Set(), saufApres = null } = {}) {
  const idx = chargerIndex(join(brut, 'conversations'));
  return [...idx.conversations.values()]
    .filter(x => !x.doublon_de && (x.nb_messages_proprio || 0) > 0 && !['jacquard', 'sous-agent', 'banc'].includes(x.lance_depuis) && x.projet !== 'jacquard-bancs' && !String(x.id).startsWith('historique:'))
    .filter(x => !exclus.has(x.chemin) || (saufApres && (x.fin || '') > saufApres))
    .filter(x => (dejaVues[`${x.dossier}|${x.id}`] ?? -1) < (x.nb_messages || 0))
    .sort((a, b) => (b.nb_messages_proprio || 0) - (a.nb_messages_proprio || 0) || String(a.debut || '').localeCompare(String(b.debut || '')))
    .slice(0, plafond);
}

// Fils déjà traités par une extraction précédente : clés de « faites » et « sautees » d'un état d'extraction
// (data/extraction-nuit/etat.json), plus une liste fixe. Chemins relatifs à Brut/conversations.
export function filsDejaTraites(etatFichiers = [], fixes = []) {
  const s = new Set();
  const rel = c => String(c).replace(/\\/g, '/').replace(/^(Brut\/)?conversations\//, '');
  for (const f of [].concat(etatFichiers).filter(Boolean)) {
    if (!existsSync(f)) continue;
    try { const j = JSON.parse(readFileSync(f, 'utf8')); for (const k of [...Object.keys(j.faites || {}), ...Object.keys(j.sautees || {})]) s.add(rel(k)); } catch {}
  }
  for (const c of fixes) s.add(rel(c));
  return s;
}
