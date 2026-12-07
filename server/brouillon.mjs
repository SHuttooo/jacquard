// Brouillon de gros projets (01/12/2026, essai validé par l’utilisateur : brouillon-integration/brouillon-essai.html).
//
// Pour un GROS projet (plusieurs jours, plusieurs parties, ou décision structurante), l'agent propose d'abord un brouillon :
// des blocs avec le POURQUOI de chacun, leur état (décidé / à trancher / idée) et leurs dépendances. L’utilisateur le retouche
// dans le panneau de droite (Plan, Carte mentale, Blocs, Dessin, texte), puis « Faire relire » (message à l'agent avec ses
// retouches) ou « Valider » (le brouillon devient le plan du fil, dans l'ordre des dépendances : server/plan-fil.mjs).
//
// Format brouillon.md (un fichier texte, lisible par tous les modèles) :
//   # Titre du projet
//   > But : une phrase
//
//   ## Titre du bloc {#id état @x,y}      ## = bloc, ### = sous-bloc, #### = sous-sous-bloc ; @x,y = place sur la toile
//   Pourquoi : une ligne
//   Dépend de : #autre, #autre2
//   > un commentaire de l’utilisateur
//   > Jacquard : une remarque de Jacquard
//
// Rangé dans le dossier du fil (à côté de CARNET.md, server/carnet.mjs) :
//   brouillon.md              le brouillon
//   .brouillon-lu.md          ce que l'agent a lu ou écrit en dernier : base des « retouches depuis ta dernière lecture »
//   brouillon-dessin.json     le tableau blanc (Excalidraw) du panneau Dessin
//   .brouillon.json           dates : créé, modifié (par qui), lu par l'agent, validé
// Rien ici n'écrit ailleurs que dans ce dossier, sauf « valider » (plan du fil, sa propre table).
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { join, dirname, resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { cheminCarnet } from './carnet.mjs';

import { ETATS, NOM_ETAT, MAX_BLOCS, lireMd, ecrireMd, differences, numeros, parentDe, ordreValidation, resume, fusionAgent, normaliserNiveaux, normEtat } from '../web/brouillon-format.js';
export { ETATS, NOM_ETAT, MAX_BLOCS, lireMd, ecrireMd, differences, numeros, parentDe, ordreValidation, resume, fusionAgent, normaliserNiveaux, normEtat };
export const FICHIER = 'brouillon.md', LU = '.brouillon-lu.md', DESSIN = 'brouillon-dessin.json', META = '.brouillon.json';
export const MAX_MD = 100_000, MAX_DESSIN = 5_000_000;
export const versionDe = md => createHash('sha1').update(String(md || '')).digest('hex').slice(0, 12);

// ---------- Stockage et routes ----------
export function createBrouillon({ db, contexte, emit = () => {}, planFil = null, root = null }) {
  const dossier = threadId => {
    const t = threadId ? db.getThread(threadId) : null;
    const c = t ? cheminCarnet({ db, projectDir: contexte.projectDir }, t) : null;
    return c ? dirname(c) : null;
  };
  const lireF = f => { try { return existsSync(f) ? readFileSync(f, 'utf8') : null; } catch { return null; } };
  const ecrireF = (f, txt) => { mkdirSync(dirname(f), { recursive: true }); const tmp = f + '.tmp'; writeFileSync(tmp, txt); renameSync(tmp, f); };
  const meta = d => { try { return JSON.parse(lireF(join(d, META)) || '{}'); } catch { return {}; } };
  const majMeta = (d, o) => ecrireF(join(d, META), JSON.stringify({ ...meta(d), ...o }, null, 1));

  /** État complet : { existe, md, brouillon, version, changements (depuis la dernière lecture de l'agent), meta }. */
  function etat(threadId) {
    const d = dossier(threadId);
    if (!d) return null;
    const md = lireF(join(d, FICHIER));
    if (md == null) return { existe: false, dossier: d };
    const br = lireMd(md), lu = lireF(join(d, LU));
    return { existe: true, dossier: d, md, lu, brouillon: br, version: versionDe(md), changements: lu == null ? [] : differences(lireMd(lu), br), meta: meta(d), resume: resume(br) };
  }

  /** Écrit le brouillon. par : 'agent' (le texte devient aussi « lu ») ou 'proprio' (garde-fou de version). */
  function ecrire(threadId, md, { par = 'proprio', version = null } = {}) {
    const d = dossier(threadId);
    if (!d) return { ok: false, code: 404, erreur: 'fil introuvable' };
    md = String(md ?? '');
    if (md.length > MAX_MD) return { ok: false, code: 413, erreur: `brouillon trop long (${MAX_MD} caractères au plus)` };
    const actuel = lireF(join(d, FICHIER));
    if (par === 'proprio' && version && actuel != null && versionDe(actuel) !== version) return { ok: false, code: 409, erreur: 'le brouillon a changé entre-temps (Jacquard l’a peut-être réécrit) : rechargé', etat: etat(threadId) };
    let br = lireMd(md);
    if (!br.blocs.length) return { ok: false, code: 400, erreur: 'aucun bloc : chaque bloc commence par « ## Titre {#id état} »' };
    if (par === 'agent') {
      // Retouches de l’utilisateur pas encore lues : l'agent les relit avant d'écrire, sinon il les effacerait.
      const lu = lireF(join(d, LU));
      if (actuel != null && lu != null && differences(lireMd(lu), lireMd(actuel)).length) return { ok: false, code: 409, erreur: 'L’utilisateur a retouché le brouillon depuis ta dernière lecture : appelle d’abord brouillon action « lire », puis réécris en gardant ses retouches.' };
      br = fusionAgent(actuel != null ? lireMd(actuel) : null, br);
    }
    const propre = ecrireMd(br);
    ecrireF(join(d, FICHIER), propre);
    const maintenant = new Date().toISOString();
    const m = meta(d);
    const o = { maj_le: maintenant, maj_par: par, ...(m.cree_le ? {} : { cree_le: maintenant }) };
    if (par === 'agent') { ecrireF(join(d, LU), propre); o.lu_le = maintenant; if (!m.agent_le) o.agent_le = maintenant; }
    majMeta(d, o);
    const e = etat(threadId);
    const t = db.getThread(threadId);
    emit({ type: 'brouillon', thread_id: threadId, project_id: t?.project_id, version: e.version, par, resume: e.resume, titre: br.titre, meta: e.meta });
    return { ok: true, etat: e };
  }

  /** L'agent lit : rend le brouillon et ses retouches depuis la dernière lecture, puis note la lecture. */
  function lire(threadId, { marquer = true } = {}) {
    const e = etat(threadId);
    if (!e) return { ok: false, code: 404, erreur: 'fil introuvable' };
    if (!e.existe) return { ok: true, existe: false, info: 'pas encore de brouillon dans ce fil (action « ecrire » pour en proposer un)' };
    if (marquer) { ecrireF(join(e.dossier, LU), e.md); majMeta(e.dossier, { lu_le: new Date().toISOString() }); }
    return { ok: true, existe: true, md: e.md, changements: e.changements, resume: e.resume };
  }

  /** Validation par l’utilisateur : le brouillon devient le plan du fil (server/plan-fil.mjs), dans l'ordre des dépendances. */
  function valider(threadId) {
    const e = etat(threadId);
    if (!e?.existe) return { ok: false, code: 404, erreur: 'pas de brouillon dans ce fil' };
    const etapes = ordreValidation(e.brouillon);
    const items = etapes.map(x => ({ texte: x.texte + (x.bloque ? ' (attend ton choix)' : ''), etat: 'a_faire', ref: 'b:' + x.id }));
    const plan = planFil ? planFil.remplacer(threadId, items, 'brouillon') : null;
    majMeta(e.dossier, { valide_le: new Date().toISOString() });
    return { ok: true, plan, etapes: etapes.length, bloquees: etapes.filter(x => x.bloque).length, a_trancher: e.brouillon.blocs.filter(b => b.etat === 'trancher').length };
  }

  function dessinLire(threadId) {
    const d = dossier(threadId); if (!d) return null;
    try { return JSON.parse(lireF(join(d, DESSIN)) || 'null'); } catch { return null; }
  }
  function dessinEcrire(threadId, elements) {
    const d = dossier(threadId); if (!d) return { ok: false, code: 404, erreur: 'fil introuvable' };
    if (elements != null && !Array.isArray(elements)) return { ok: false, code: 400, erreur: 'elements : une liste' };
    const txt = JSON.stringify({ elements: elements || [], maj_le: new Date().toISOString() });
    if (txt.length > MAX_DESSIN) return { ok: false, code: 413, erreur: 'dessin trop lourd (5 Mo au plus)' };
    ecrireF(join(d, DESSIN), txt);
    return { ok: true };
  }

  /** Outil des agents « brouillon » (route /api/agent/brouillon) : ecrire, lire, diff. N'agit que sur le fil de l'agent. */
  function agir(threadId, b = {}) {
    const action = String(b.action || (b.md || b.contenu ? 'ecrire' : 'lire'));
    if (action === 'ecrire') {
      const r = ecrire(threadId, b.md ?? b.contenu, { par: 'agent' });
      if (!r.ok) return r;
      return { ok: true, resume: r.etat.resume, note: 'Brouillon enregistré : il s’ouvre à droite du fil et une carte cliquable est dans ta réponse. Dans le fil, 3 lignes au plus : ce que tu proposes et ce que l’utilisateur doit trancher. Attends sa relecture avant d’agir sur les points à trancher.' };
    }
    if (action === 'lire') return lire(threadId);
    if (action === 'diff') {
      const e = etat(threadId);
      if (!e) return { ok: false, code: 404, erreur: 'fil introuvable' };
      return e.existe ? { ok: true, changements: e.changements, resume: e.resume } : { ok: true, existe: false, changements: [] };
    }
    return { ok: false, code: 400, erreur: 'action : ecrire, lire ou diff' };
  }

  // Excalidraw, React et React DOM (builds UMD) servis par Jacquard depuis node_modules : aucun CDN.
  const VENDOR = root ? {
    excalidraw: join(root, 'node_modules', '@excalidraw', 'excalidraw', 'dist'),
    react: join(root, 'node_modules', 'react', 'umd'),
    'react-dom': join(root, 'node_modules', 'react-dom', 'umd'),
  } : {};
  const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.map': 'application/json' };
  function vendor(req, res, p) {
    const m = p.match(/^\/vendor\/(excalidraw|react|react-dom)\/(.+)$/);
    if (!m || !VENDOR[m[1]]) return false;
    const base = VENDOR[m[1]], f = resolve(base, decodeURIComponent(m[2]));
    if (!f.startsWith(base + sep) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('absent (npm ci)'); return true; }
    const ext = (f.match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase();
    res.writeHead(200, { 'content-type': TYPES[ext] || 'application/octet-stream', 'cache-control': 'private, max-age=604800', 'x-content-type-options': 'nosniff' });
    res.end(readFileSync(f));
    return true;
  }

  /** Routes de l'interface ; rend true si la route a répondu. */
  async function routes(req, res, { p, U, owns, json, readBody }) {
    if (req.method === 'GET' && p.startsWith('/vendor/')) return vendor(req, res, p);
    const m = p.match(/^\/api\/fils\/([\w-]+)\/brouillon(\/dessin|\/valider)?$/);
    if (!m) return false;
    const t = db.getThread(m[1]);
    if (!t || !owns(U, t.project_id)) { json(res, 404, { error: 'fil introuvable' }); return true; }
    const quoi = m[2] || '';
    if (quoi === '' && req.method === 'GET') {
      const e = etat(t.id);
      if (!e) { json(res, 404, { error: 'fil introuvable' }); return true; }
      const { dossier: _d, ...sansDossier } = e;
      json(res, 200, sansDossier); return true;
    }
    if (quoi === '' && req.method === 'PUT') {
      const b = await readBody(req);
      const r = ecrire(t.id, b.md, { par: 'proprio', version: b.version || null });
      if (!r.ok) { const { dossier: _d, ...e } = r.etat || {}; json(res, r.code || 400, { error: r.erreur, ...(r.etat ? { etat: e } : {}) }); return true; }
      const { dossier: _d, ...e } = r.etat;
      json(res, 200, { ok: true, ...e }); return true;
    }
    if (quoi === '/dessin' && req.method === 'GET') { json(res, 200, dessinLire(t.id) || { elements: null }); return true; }
    if (quoi === '/dessin' && req.method === 'PUT') {
      const b = await readBody(req);
      const r = dessinEcrire(t.id, b.elements);
      json(res, r.ok ? 200 : r.code || 400, r.ok ? { ok: true } : { error: r.erreur }); return true;
    }
    if (quoi === '/valider' && req.method === 'POST') {
      const r = valider(t.id);
      json(res, r.ok ? 200 : r.code || 400, r.ok ? r : { error: r.erreur }); return true;
    }
    json(res, 405, { error: 'méthode non permise' }); return true;
  }

  return { dossier, etat, ecrire, lire, valider, dessinLire, dessinEcrire, agir, routes };
}
