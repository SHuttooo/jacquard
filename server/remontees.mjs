// Remontée automatique des bugs du harnais (demande de l’utilisateur, 29/11) : un agent qui tombe sur un outil de Jacquard
// cassé le signale (outil signaler_bug_harnais), et toute erreur 500 de /api/agent/* est remontée d'office. Le serveur
// écrit une fiche par bug dans jacquard-next/donnees/remontees/<empreinte>.json et dépose un message dans la boîte du
// projet jacquard-next SANS réveiller son coordinateur (il le lira à son prochain tour). Anti-doublon par empreinte
// (outil + erreur normalisée) : le même bug ne fait qu'incrémenter le compteur de sa fiche.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const PROJET_REMONTEES = 'jacquard-next';
const SENSIBLE = /token|secret|password|mot_de_passe|passe|phrase|cle_api|api_key|cookie|authorization/i;

// Erreur normalisée : sans nombres, ids ni chemins temporaires, pour que la même panne ait la même empreinte.
export const normaliserErreur = e => String(e || '').toLowerCase()
  .replace(/[0-9a-f]{8}-[0-9a-f-]{9,}/g, '<id>').replace(/\b[0-9a-f]{12,}\b/g, '<id>').replace(/\d+/g, '<n>')
  .replace(/\/tmp\/[^\s'"»]+/g, '<tmp>').replace(/\s+/g, ' ').trim().slice(0, 300);
export const empreinteBug = (outil, erreur) => createHash('sha1').update(`${String(outil || '?').trim()}|${normaliserErreur(erreur)}`).digest('hex').slice(0, 12);

function masquer(v, n = 0) {
  if (n > 4) return '…';
  if (Array.isArray(v)) return v.slice(0, 20).map(x => masquer(x, n + 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('_')).slice(0, 40).map(([k, x]) => [k, SENSIBLE.test(k) ? '[masqué]' : masquer(x, n + 1)]));
  if (typeof v === 'string') return v.length > 500 ? v.slice(0, 500) + '…' : v;
  return v;
}

// prevenir(thread_id, texte, cle) : UNE ligne dans le fil où c'est arrivé (message « evenement », sans tour de modèle ni
// demande ; autoAm.prevenir, une fois par sujet et par fil). Remontée automatique visible (#2, l’utilisateur, 30/11).
export const ligneRemontee = ({ outil, erreur, source, deja = false, occurrences = 1 }) =>
  `Signalé à Évolution : ${source === 'serveur' ? 'erreur de l’outil' : 'bug de l’outil'} « ${String(outil || '?').slice(0, 60)} » — ${String(erreur || '').replace(/\s+/g, ' ').trim().slice(0, 160)}${deja ? ` (déjà connu, ${occurrences}e fois)` : ''}`;
export function createRemontees({ db, dossier = () => null, journal = () => {}, prevenir = () => null }) {
  const signalerDansFil = (spec, r) => { try { if (spec.th) prevenir(spec.th, ligneRemontee({ outil: spec.outil, erreur: spec.erreur, source: spec.source, deja: r.deja, occurrences: r.occurrences }), `remontee:${r.empreinte}`); } catch {} return r; };
  /** spec : { outil, erreur, arguments, source ('agent' | 'serveur'), from, th, contexte } → { ok, empreinte, deja, fichier } */
  function remonter(spec = {}) {
    const outil = String(spec.outil || '?').slice(0, 80), erreur = String(spec.erreur || '').slice(0, 2000);
    if (!erreur.trim()) return { ok: false, error: 'erreur vide : décris ce qui a échoué' };
    const emp = empreinteBug(outil, erreur);
    const dir = dossier(); if (!dir) return { ok: false, error: 'dossier des remontées introuvable' };
    mkdirSync(dir, { recursive: true });
    const f = join(dir, `${emp}.json`), at = new Date().toISOString();
    if (existsSync(f)) {
      let x = {}; try { x = JSON.parse(readFileSync(f, 'utf8')); } catch {}
      x.occurrences = (x.occurrences || 1) + 1; x.derniere = at;
      x.fils = [...new Set([...(x.fils || []), spec.th].filter(Boolean))].slice(-20);
      writeFileSync(f, JSON.stringify(x, null, 1));
      return signalerDansFil(spec, { ok: true, empreinte: emp, deja: true, occurrences: x.occurrences, fichier: f });
    }
    const fiche = { empreinte: emp, outil, erreur, arguments: masquer(spec.arguments ?? null), source: spec.source || 'agent', projet: spec.from || null, fils: spec.th ? [spec.th] : [],
      contexte: spec.contexte ? String(spec.contexte).slice(0, 1000) : null, premiere: at, derniere: at, occurrences: 1, statut: 'nouveau' };
    writeFileSync(f, JSON.stringify(fiche, null, 1));
    // Boîte du projet jacquard-next, sans réveil (pas de message dans le fil du coordinateur, pas de tour de modèle).
    try {
      if (db.getProject(PROJET_REMONTEES)) db.sendMail({ from_project: spec.from && db.getProject(spec.from) ? spec.from : 'jacquard', from_thread: spec.th || null, to_project: PROJET_REMONTEES,
        texte: `🐞 Bug du harnais remonté (${fiche.source === 'serveur' ? 'erreur 500 automatique' : 'signalé par un agent'}) : outil « ${outil} » — ${erreur.slice(0, 300)}\nFiche : donnees/remontees/${emp}.json` });
    } catch (e) { journal(`Remontée ${emp} : boîte de ${PROJET_REMONTEES} indisponible (${e.message})`); }
    journal(`Bug du harnais remonté (${outil}) : ${erreur.slice(0, 160)} → donnees/remontees/${emp}.json`);
    return signalerDansFil(spec, { ok: true, empreinte: emp, deja: false, fichier: f });
  }
  return { remonter };
}
