// Module Candidatures (#125, 01/12) : suivi des candidatures de l’utilisateur (entreprise, poste, date, état, relances,
// documents), vue #/candidatures (web/candidatures.js).
//
// Données : Suivi/candidatures/candidatures.json, niveau N2 (perso) — jamais de secret (refusé), jamais de montant
// (salaire, prétentions : N3, à ranger à part dans Suivi/_prive, pas ici ; refusé avec l'explication). Chaque changement
// est aussi ajouté à candidatures-journal.jsonl (ajout seul). Rien n'est jamais supprimé : on passe une candidature à
// « abandonnée ». Sans dossier Suivi (instances de test), le dossier de données de Jacquard sert.
//
// Relances : une candidature envoyée (ou relancée) sans réponse depuis N jours (relance_jours, 10 par défaut ; au plus
// relances_max relances, 1 par défaut, comme la skill « candidature ») reçoit un GESTE dans « En attente de toi » :
// « Relancer <entreprise> … ». Jacquard n'envoie jamais rien : l’utilisateur prépare et envoie lui-même, puis note la relance.
//
// Gabarits réutilisés : la skill intégrée « candidature » (lettre, CV, mail, fiche) et le gabarit de projet
// « candidature » (config/gabarits/candidature.yaml) ; « Préparer avec Jacquard » rend la consigne à donner à un fil.
//
// Routes (session de l’utilisateur seulement ; les agents n'ont pas de session) :
//   GET   /api/candidatures                    liste (+ relance due, jours sans réponse)
//   POST  /api/candidatures                    nouvelle candidature
//   GET   /api/candidatures/<id>               une candidature
//   PATCH /api/candidatures/<id>               modifier (état, notes, documents…)
//   POST  /api/candidatures/<id>/relance       relance faite par l’utilisateur { date?, note? }
//   POST  /api/candidatures/<id>/preparer      consigne pour préparer lettre / CV / relance avec Jacquard
//   POST  /api/candidatures/relances           propose maintenant les relances dues (aussi toutes les heures)
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { masquer } from './importeurs/secrets.mjs';

export const ETATS = { a_envoyer: 'À envoyer', envoyee: 'Envoyée', relancee: 'Relancée', entretien: 'Entretien', refus: 'Refus', acceptee: 'Acceptée', abandonnee: 'Abandonnée' };
export const ATTEND_REPONSE = new Set(['envoyee', 'relancee']);
export const REGLAGES_DEFAUT = { relance_jours: 10, relances_max: 1 };
export const NIVEAU = 'N2';
// Montants (salaire, prétentions) : N3 selon les règles de Suivi, jamais dans un fichier N2.
export const MONTANT = /\d[\d\s.,]*\s?(€|k€|eur\b|euros?\b|\$|usd\b|£)|(€|\$|£)\s?\d|\b\d{2,3}\s?k\s?(€|brut|net|\/\s?an|par an)/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ligne = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function reglagesCandidatures(r = {}) {
  const n = (v, d, min, max) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(max, Math.max(min, Math.round(Number(v)))) : d);
  return { relance_jours: n(r.relance_jours, REGLAGES_DEFAUT.relance_jours, 1, 90), relances_max: n(r.relances_max, REGLAGES_DEFAUT.relances_max, 0, 5) };
}

/** Contrôle d'un texte N2 : ni secret, ni montant. → message d'erreur ou null. Pur. */
export function refusN2(champ, t) {
  const s = String(t ?? '');
  if (!s) return null;
  if (masquer(s).secrets?.length) return `${champ} : un secret (clé, jeton, mot de passe) a été repéré ; rien de secret ici (niveau N2).`;
  if (MONTANT.test(s)) return `${champ} : pas de montant ici (salaire, prétentions = niveau N3, à ranger à part dans Suivi/_prive).`;
  return null;
}

/** Nettoie et valide les champs envoyés par la page. → { valeurs } ou { error }. Pur. */
export function validerCandidature(b = {}, { creation = false, aujourdhui = new Date().toISOString().slice(0, 10) } = {}) {
  const v = {};
  const texte = (k, n) => { if (b[k] === undefined) return; v[k] = ligne(b[k], n); };
  texte('entreprise', 120); texte('poste', 160); texte('contact', 160); texte('source', 120);
  if (b.notes !== undefined) v.notes = String(b.notes ?? '').replace(/\r\n/g, '\n').trim().slice(0, 3000);
  if (b.lien !== undefined) {
    const l = ligne(b.lien, 500);
    if (l && !/^https?:\/\/\S+$/.test(l)) return { error: 'lien : adresse web (https://…) de l’offre' };
    v.lien = l;
  }
  if (b.date !== undefined) { const d = ligne(b.date, 10); if (d && !DATE.test(d)) return { error: 'date : AAAA-MM-JJ' }; v.date = d || null; }
  if (b.etat !== undefined) { if (!ETATS[b.etat]) return { error: `état : ${Object.keys(ETATS).join(', ')}` }; v.etat = b.etat; }
  if (b.documents !== undefined) {
    if (!Array.isArray(b.documents)) return { error: 'documents : une liste { nom, chemin }' };
    v.documents = [];
    for (const d of b.documents.slice(0, 20)) {
      const nom = ligne(d?.nom, 80), chemin = ligne(d?.chemin, 500);
      if (!chemin) continue;
      if (!/^(https?:\/\/|\/|[A-Za-z]:[\\/]|\\\\)/.test(chemin)) return { error: `document « ${nom || chemin} » : chemin absolu (NAS ou PC) ou adresse web` };
      v.documents.push({ nom: nom || chemin.split(/[\\/]/).pop(), chemin });
    }
  }
  if (creation) {
    if (!v.entreprise) return { error: 'entreprise : obligatoire' };
    v.etat ||= 'a_envoyer';
    if (v.date === undefined || v.date === null) v.date = v.etat === 'a_envoyer' ? null : aujourdhui;
  }
  for (const [k, x] of Object.entries(v)) {
    const e = k === 'documents' ? x.map(d => refusN2('document', `${d.nom} ${d.chemin}`)).find(Boolean) : refusN2(k, x);
    if (e) return { error: e };
  }
  return { valeurs: v };
}

const jours = (de, a) => Math.floor((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86400e3);
const plus = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);

/** Où en est la relance d'une candidature ? → { depuis, jours, due, prochaine } (dates AAAA-MM-JJ). Pur. */
export function etatRelance(c, aujourdhui, reglages = REGLAGES_DEFAUT) {
  const R = reglagesCandidatures(reglages);
  if (!ATTEND_REPONSE.has(c.etat)) return { depuis: null, jours: null, due: false, prochaine: null };
  const rel = (c.relances || []).map(r => r.date).filter(Boolean).sort();
  const depuis = rel.at(-1) || c.date;
  if (!depuis) return { depuis: null, jours: null, due: false, prochaine: null };
  const j = jours(depuis, aujourdhui);
  const reste = (c.relances || []).length < R.relances_max;
  return { depuis, jours: j, due: reste && j >= R.relance_jours, prochaine: reste ? plus(depuis, R.relance_jours) : null };
}

/** Consigne « Préparer avec Jacquard » : réutilise la skill et le gabarit « candidature ». Pur. */
export function consignePreparer(c, quoi = 'lettre') {
  const objet = { lettre: 'la lettre de motivation et le CV adapté', relance: 'un mail de relance court (120 mots au plus)', entretien: 'l’entretien (skill preparation-entretien)' }[quoi] || 'la candidature';
  return [`Prépare ${objet} pour ma candidature chez ${c.entreprise}${c.poste ? ` (${c.poste})` : ''}.`,
    'Suis la skill « candidature » (lire_skill candidature) : lis d’abord mon dossier Candidature/<Entreprise>/, Parcours/ et la dernière version de mon CV ; n’invente rien sur mon parcours.',
    c.lien ? `Offre : ${c.lien}` : '', c.contact ? `Contact : ${c.contact}` : '',
    c.documents?.length ? `Documents déjà prêts : ${c.documents.map(d => `${d.nom} (${d.chemin})`).join(' ; ')}` : '',
    'Range les fichiers dans Candidature/<Entreprise>/. N’envoie rien : propose le mail avec proposer_envoi, c’est moi qui envoie.',
    'Projet conseillé : un projet au gabarit « candidature » (données personnelles, pas de navigateur qui agit).'].filter(Boolean).join('\n');
}

export function createCandidatures({ dossier, reglages = () => ({}), attente = null, aujourdhui = () => new Date().toISOString().slice(0, 10), maintenant = () => new Date().toISOString() }) {
  const fichier = () => join(dossier(), 'candidatures.json');
  const journalF = () => join(dossier(), 'candidatures-journal.jsonl');
  function assurer() {
    const d = dossier(); mkdirSync(d, { recursive: true });
    const lz = join(d, 'LISEZMOI.md');
    if (!existsSync(lz)) writeFileSync(lz, '# Candidatures (niveau N2)\n\nTenu par Jacquard (vue #/candidatures). candidatures.json : une entrée par candidature ; candidatures-journal.jsonl : chaque changement (ajout seul).\nRien de secret, aucun montant (salaire, prétentions : N3, dans Suivi/_prive). Rien n\'est supprimé : une candidature close passe à « abandonnée ».\n');
  }
  function lire() { try { const o = JSON.parse(readFileSync(fichier(), 'utf8')); return Array.isArray(o.candidatures) ? o.candidatures : []; } catch { return []; } }
  function ecrire(l, ev) {
    assurer();
    writeFileSync(fichier(), JSON.stringify({ niveau: NIVEAU, maj: maintenant(), candidatures: l }, null, 1));
    if (ev) appendFileSync(journalF(), JSON.stringify({ at: maintenant(), niveau: NIVEAU, ...ev }) + '\n');
  }
  const vue = c => ({ ...c, etat_nom: ETATS[c.etat] || c.etat, relance: etatRelance(c, aujourdhui(), reglages()) });
  function lister({ etat = null, q = '' } = {}) {
    const m = String(q || '').toLowerCase();
    return lire().filter(c => (!etat || c.etat === etat) && (!m || `${c.entreprise} ${c.poste} ${c.contact}`.toLowerCase().includes(m)))
      .map(vue).sort((a, b) => Number(b.relance.due) - Number(a.relance.due) || String(b.date || '9').localeCompare(String(a.date || '9')) || b.id - a.id);
  }
  function une(id) { const c = lire().find(x => x.id === Number(id)); return c ? vue(c) : null; }
  function ajouter(b) {
    const r = validerCandidature(b, { creation: true, aujourdhui: aujourdhui() });
    if (r.error) return r;
    const l = lire();
    const c = { id: l.reduce((n, x) => Math.max(n, x.id), 0) + 1, niveau: NIVEAU, entreprise: '', poste: '', contact: '', source: '', lien: '', notes: '', documents: [], relances: [], ...r.valeurs, cree_le: maintenant(), maj: maintenant() };
    l.push(c); ecrire(l, { action: 'ajout', id: c.id, entreprise: c.entreprise, etat: c.etat });
    return { candidature: vue(c) };
  }
  function modifier(id, b) {
    const l = lire(), c = l.find(x => x.id === Number(id));
    if (!c) return { code: 404, error: 'candidature introuvable' };
    const r = validerCandidature(b, { aujourdhui: aujourdhui() });
    if (r.error) return r;
    if (r.valeurs.entreprise === '') return { error: 'entreprise : obligatoire' };
    // Passage à « envoyée » sans date : la date d'envoi est aujourd'hui (point de départ des relances).
    if (r.valeurs.etat === 'envoyee' && !c.date && !r.valeurs.date) r.valeurs.date = aujourdhui();
    const avant = c.etat;
    Object.assign(c, r.valeurs, { maj: maintenant() });
    ecrire(l, { action: 'modif', id: c.id, champs: Object.keys(r.valeurs), ...(avant !== c.etat ? { etat: `${avant} → ${c.etat}` } : {}) });
    if (!ATTEND_REPONSE.has(c.etat)) fermerGeste(c, 'plus besoin : la candidature a avancé');
    return { candidature: vue(c) };
  }
  function fermerGeste(c, raison) {
    const q = c.relance_proposee?.id;
    if (!q || !attente) return;
    try { attente.ecarter?.(q, { raison }); } catch {}
  }
  function noterRelance(id, { date = null, note = '' } = {}) {
    const l = lire(), c = l.find(x => x.id === Number(id));
    if (!c) return { code: 404, error: 'candidature introuvable' };
    const d = date ? ligne(date, 10) : aujourdhui();
    if (!DATE.test(d)) return { error: 'date : AAAA-MM-JJ' };
    const n = ligne(note, 300); const e = refusN2('note', n); if (e) return { error: e };
    c.relances = [...(c.relances || []), { date: d, ...(n ? { note: n } : {}) }];
    if (ATTEND_REPONSE.has(c.etat) || c.etat === 'a_envoyer') c.etat = 'relancee';
    c.maj = maintenant();
    // Le geste « Relancer … » de En attente se coche : c'est fait, par l’utilisateur.
    if (c.relance_proposee?.id && attente) { try { attente.cocher?.(c.relance_proposee.id, { par: 'candidature', info: 'relance notée dans #/candidatures' }); } catch {} }
    ecrire(l, { action: 'relance', id: c.id, date: d });
    return { candidature: vue(c) };
  }
  /** Relances dues → un geste dans « En attente de toi » par candidature (jamais d'envoi). → { proposees: [...] } */
  function verifierRelances() {
    if (!attente) return { proposees: [], error: '« En attente » indisponible' };
    const l = lire(), out = [];
    let change = false;
    for (const c of l) {
      const r = etatRelance(c, aujourdhui(), reglages());
      const n = (c.relances || []).length + 1;
      if (!r.due || c.relance_proposee?.n === n) continue;
      const d = attente.deposer({ proprio: 'proprio', from: null, th: null, type: 'geste', interne: true, cle: `candidature-relance:${c.id}:${n}`,
        titre: `Relancer ${c.entreprise}${c.poste ? ` (${ligne(c.poste, 60)})` : ''} : sans réponse depuis ${r.jours} jours`,
        detail: `Jacquard n'envoie rien. Ouvre la candidature (#/candidatures/${c.id}), prépare la relance (« Préparer avec Jacquard » › relance : mail court, skill candidature) et envoie-la toi-même ; puis « Relance faite » dans la candidature.`,
        lien: `#/candidatures/${c.id}` });
      if (d?.error) continue;
      c.relance_proposee = { n, id: d.id, numero: d.numero, le: maintenant() };
      change = true;
      out.push({ id: c.id, entreprise: c.entreprise, numero: d.numero, deja: !!d.deja });
    }
    if (change) ecrire(l, { action: 'relances-proposees', ids: out.map(x => x.id) });
    return { proposees: out };
  }
  function preparer(id, quoi) { const c = une(id); if (!c) return { code: 404, error: 'candidature introuvable' }; return { consigne: consignePreparer(c, quoi), skill: 'candidature', gabarit: 'candidature' }; }
  return { lister, une, ajouter, modifier, noterRelance, verifierRelances, preparer, fichier, reglages: () => reglagesCandidatures(reglages()) };
}

export function createRoutesCandidatures({ store, json, readBody, audit = () => {} }) {
  return async function routes(req, res, url, U) {
    const p = url.pathname;
    if (p !== '/api/candidatures' && !p.startsWith('/api/candidatures/')) return false;
    if (!U || U.id !== 'proprio') { json(res, 403, { error: 'candidatures : réservé au compte principal' }); return true; }
    const S = store();
    const rendre = r => json(res, r.error ? (r.code || 400) : 200, r);
    let m;
    try {
      if (p === '/api/candidatures' && req.method === 'GET') { json(res, 200, { candidatures: S.lister({ etat: url.searchParams.get('etat'), q: url.searchParams.get('q') || '' }), etats: ETATS, reglages: S.reglages(), niveau: NIVEAU }); return true; }
      if (p === '/api/candidatures' && req.method === 'POST') { const r = S.ajouter(await readBody(req)); if (!r.error) audit(req, { action: 'candidature-ajoutee', id: r.candidature.id }); rendre(r); return true; }
      if (p === '/api/candidatures/relances' && req.method === 'POST') { rendre(S.verifierRelances()); return true; }
      if ((m = p.match(/^\/api\/candidatures\/(\d+)$/))) {
        if (req.method === 'GET') { const c = S.une(m[1]); json(res, c ? 200 : 404, c ? { candidature: c } : { error: 'candidature introuvable' }); return true; }
        if (req.method === 'PATCH') { rendre(S.modifier(m[1], await readBody(req))); return true; }
      }
      if ((m = p.match(/^\/api\/candidatures\/(\d+)\/relance$/)) && req.method === 'POST') { rendre(S.noterRelance(m[1], await readBody(req).catch(() => ({})))); return true; }
      if ((m = p.match(/^\/api\/candidatures\/(\d+)\/preparer$/)) && req.method === 'POST') { const b = await readBody(req).catch(() => ({})); rendre(S.preparer(m[1], b.quoi)); return true; }
      json(res, 404, { error: 'route inconnue' }); return true;
    } catch (e) { json(res, 400, { error: e.message }); return true; }
  };
}
