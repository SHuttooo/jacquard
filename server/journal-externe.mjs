// Envoi des actions des agents au journal infalsifiable (service jacquard-journal, server/journal-service.mjs).
// Source de vérité : ce que le serveur voit dans le flux de la CLI (stream-json, relayé par runner.bus), pas ce que l'agent
// raconte. Sont envoyés : chaque appel d'outil et son résultat (résumé), les demandes de permission, les refus, demandes et
// décisions du garde (suivi des fichiers garde-*.jsonl), les débuts et fins de tour.
// Ne bloque jamais : file en mémoire, nouvel essai avec délai croissant, indisponibilité signalée dans l'activité.
//
// Interface fixe (utilisée par d'autres modules) :
//   journalExterne({ source, type, fil, projet, outil, entree, resultat, decision, donnees }) → rien (mise en file)
// Réglages : JACQUARD_JOURNAL_URL (défaut http://jacquard-journal:7791), JACQUARD_JOURNAL_JETON_FICHIER (fichier monté en lecture
// seule, refusé à la sandbox des agents ; défaut /run/secrets/journal_jeton). Jamais de jeton en variable d'environnement :
// les CLI des agents héritent de l'environnement du serveur.
import { readFileSync, existsSync, statSync, openSync, readSync, closeSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const URL_JOURNAL = (process.env.JACQUARD_JOURNAL_URL || 'http://jacquard-journal:7791').replace(/\/+$/, '');
const FICHIER_JETON = process.env.JACQUARD_JOURNAL_JETON_FICHIER || '/run/secrets/journal_jeton';
const MAX_FILE = 20000, LOT = 100, MAX_CHAMP = 4096;

let jeton = null, actif = false, signaler = () => {};
const file = [];
let perdues = 0, envoiEnCours = false, delai = 1000, minuteur = null, indisponibleDepuis = null;

function lireJeton() {
  try { if (existsSync(FICHIER_JETON)) { const t = readFileSync(FICHIER_JETON, 'utf8').trim(); if (t.length >= 16) return t; } } catch {}
  return null;
}
const court = (v, max = MAX_CHAMP) => {
  if (v == null) return null;
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > max ? s.slice(0, max) + '…' : s ?? null;
};

/** Met un évènement en file pour le journal. Ne lève jamais, ne bloque jamais. */
export function journalExterne(e) {
  try {
    if (!e || !e.source || !e.type) return;
    if (file.length >= MAX_FILE) { file.shift(); perdues++; }
    file.push({ source: String(e.source), type: String(e.type), fil: e.fil ?? null, projet: e.projet ?? null, outil: e.outil ?? null,
      entree: court(e.entree), resultat: court(e.resultat), decision: e.decision ?? null, donnees: e.donnees ?? null, at: new Date().toISOString() });
    planifier(0);
  } catch {}
}

function planifier(ms) {
  if (!actif || envoiEnCours || minuteur) return;
  minuteur = setTimeout(() => { minuteur = null; vider(); }, ms);
  minuteur.unref?.();
}

async function vider() {
  if (!actif || envoiEnCours || !file.length) return;
  envoiEnCours = true;
  try {
    while (file.length) {
      if (perdues) { file.unshift({ source: 'jacquard', type: 'perte', decision: 'file_pleine', donnees: { lignes_perdues: perdues }, at: new Date().toISOString() }); perdues = 0; }
      const lot = file.slice(0, LOT);
      const r = await fetch(`${URL_JOURNAL}/ajouter`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-journal-jeton': jeton }, body: JSON.stringify({ lignes: lot }), signal: AbortSignal.timeout(10000) });
      if (r.status === 400) { // lot refusé (ligne invalide) : on ne bloque pas toute la file pour autant
        file.splice(0, lot.length);
        file.unshift({ source: 'jacquard', type: 'lot_refuse', decision: 'refuse_par_le_journal', donnees: { lignes: lot.length, erreur: (await r.text()).slice(0, 300) }, at: new Date().toISOString() });
        continue;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      file.splice(0, lot.length);
      if (indisponibleDepuis) {
        signaler(`Journal externe de nouveau joignable (indisponible depuis ${indisponibleDepuis}) : file envoyée`, 'info');
        indisponibleDepuis = null;
      }
      delai = 1000;
    }
  } catch (e) {
    if (!indisponibleDepuis) {
      indisponibleDepuis = new Date().toISOString();
      signaler(`Journal externe indisponible (${String(e.message || e).slice(0, 120)}) : actions gardées en mémoire (${file.length}), nouvel essai automatique`, 'alerte');
    }
    delai = Math.min(delai * 2, 60000);
    envoiEnCours = false;
    return planifier(delai);
  }
  envoiEnCours = false;
  if (file.length) planifier(0);
}

// ---------- Suivi des fichiers du garde (ajout seul) ----------
// Positions gardées dans data/ (hors écriture des agents) : après un redémarrage, on reprend où on en était.
function suivreFichiers({ journaux, dataDir }) {
  const F = [
    { cle: 'refus', chemin: join(journaux, 'garde-refus.jsonl'), vers: j => ({ source: 'garde', type: 'refus', fil: j.fil, projet: j.projet, outil: j.tool, entree: j.input, decision: 'refusé', donnees: { raison: court(j.reason, 1000) } }) },
    { cle: 'demandes', chemin: join(journaux, 'garde-demandes.jsonl'), vers: j => ({ source: 'garde', type: 'demande', fil: j.fil, projet: j.projet, outil: j.tool, entree: j.cible, decision: 'demandé', donnees: { raisons: j.raisons, suppression: !!j.suppression, id: j.id || j.tool_use_id || null } }) },
    { cle: 'decisions', chemin: join(journaux, 'garde-decisions.jsonl'), vers: j => ({ source: 'serveur', type: 'decision', fil: j.fil, projet: j.projet, outil: j.outil, entree: j.cible, decision: j.decision, donnees: { regle: j.regle, ...(j.detail ? { detail: j.detail } : {}) } }) },
  ];
  const fPos = join(dataDir, 'journal-externe-positions.json');
  let pos = {}; try { pos = JSON.parse(readFileSync(fPos, 'utf8')); } catch {}
  for (const f of F) if (pos[f.cle] == null) { try { pos[f.cle] = statSync(f.chemin).size; } catch { pos[f.cle] = 0; } } // première fois : à partir de maintenant
  const reste = {};
  const sauver = () => { try { writeFileSync(fPos + '.tmp', JSON.stringify(pos)); renameSync(fPos + '.tmp', fPos); } catch {} };
  sauver();
  const tour = () => {
    let change = false;
    for (const f of F) {
      let taille; try { taille = statSync(f.chemin).size; } catch { continue; }
      if (taille < pos[f.cle]) { // fichier remplacé ou raccourci : on le signale et on repart du début
        journalExterne({ source: 'jacquard', type: 'fichier_garde_raccourci', outil: f.cle, decision: 'alerte', donnees: { avant: pos[f.cle], apres: taille } });
        pos[f.cle] = 0; reste[f.cle] = ''; change = true;
      }
      if (taille === pos[f.cle]) continue;
      const n = Math.min(taille - pos[f.cle], 4 * 1024 * 1024), buf = Buffer.alloc(n);
      const fd = openSync(f.chemin, 'r'); try { readSync(fd, buf, 0, n, pos[f.cle]); } finally { closeSync(fd); }
      pos[f.cle] += n; change = true;
      const lignes = ((reste[f.cle] || '') + buf.toString('utf8')).split('\n');
      reste[f.cle] = lignes.pop();
      for (const l of lignes) {
        if (!l.trim()) continue;
        let j; try { j = JSON.parse(l); } catch { journalExterne({ source: 'garde', type: 'ligne_illisible', outil: f.cle, entree: l }); continue; }
        journalExterne(f.vers(j));
      }
    }
    if (change) sauver();
  };
  const t = setInterval(() => { try { tour(); } catch {} }, 2000); t.unref?.();
}

// ---------- Branchement sur le bus du runner ----------
export function brancherJournalExterne({ runner, journaux, dataDir }) {
  jeton = lireJeton();
  signaler = (texte, niveau) => { try { runner.logActivity({ agent: 'jacquard', texte, niveau }); } catch {} };
  if (!jeton) { console.log(`journal externe : désactivé (pas de jeton dans ${FICHIER_JETON})`); return { actif: false }; }
  actif = true;
  const fils = new Map(); // fil → { projet, fournisseur, modele }
  const outils = new Map(); // id d'appel → { nom, fil }
  runner.bus.on('ev', ev => {
    try {
      const f = fils.get(ev.thread_id) || {};
      if (ev.type === 'busy') {
        if (ev.busy) fils.set(ev.thread_id, { projet: ev.project_id });
        journalExterne({ source: 'serveur', type: ev.busy ? 'tour_debut' : 'tour_fin', fil: ev.thread_id, projet: ev.project_id ?? f.projet });
        if (!ev.busy) setTimeout(() => { if (!runner.running?.has?.(ev.thread_id)) fils.delete(ev.thread_id); }, 60e3).unref?.();
      } else if (ev.type === 'stream_start') {
        fils.set(ev.thread_id, { ...f, projet: ev.project_id ?? f.projet, fournisseur: ev.provider, modele: ev.model });
      } else if (ev.type === 'tool' && ev.tool) {
        const t = ev.tool;
        if (t.id) { outils.set(t.id, { nom: t.name }); if (outils.size > 5000) outils.delete(outils.keys().next().value); }
        journalExterne({ source: 'cli', type: 'outil', fil: ev.thread_id, projet: f.projet, outil: t.name, entree: t.input, donnees: { id: t.id, phrase: court(t.phrase, 300), fournisseur: f.fournisseur, modele: f.modele } });
      } else if (ev.type === 'tool_result') {
        const t = outils.get(ev.id); outils.delete(ev.id);
        journalExterne({ source: 'cli', type: 'resultat', fil: ev.thread_id, projet: f.projet, outil: t?.nom ?? null, resultat: ev.text, decision: ev.error ? 'erreur' : 'ok', donnees: { id: ev.id } });
      } else if (ev.type === 'permission' && ev.permission) {
        const d = ev.permission;
        journalExterne({ source: 'serveur', type: 'permission', fil: d.thread_id ?? ev.thread_id, projet: d.project_id ?? ev.project_id, outil: d.outil, entree: d.cible, decision: 'demandé', donnees: { id: d.id, raisons: d.raisons, suppression: !!d.suppression } });
      } else if (ev.type === 'permission_fin') {
        journalExterne({ source: 'serveur', type: 'permission_fin', fil: ev.thread_id, projet: ev.project_id, donnees: { id: ev.id } });
      } else if (ev.type === 'pause_filet') {
        journalExterne({ source: 'serveur', type: 'pause_filet', fil: ev.thread_id, projet: ev.project_id, decision: ev.raison });
      }
    } catch {}
  });
  suivreFichiers({ journaux, dataDir });
  journalExterne({ source: 'serveur', type: 'demarrage_serveur', donnees: { pid: process.pid } });
  console.log(`journal externe : actif (${URL_JOURNAL})`);
  return { actif: true, file: () => file.length };
}
