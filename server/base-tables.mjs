// Explorateur des tables de jacquard.db (#105, 30/11) : onglet « Tables » de #/base, pour l’utilisateur seulement.
//
// LECTURE SEULE, à trois niveaux : connexion SQLite ouverte en readOnly + PRAGMA query_only ; seules des requêtes SELECT
// construites ici (noms de table vérifiés contre sqlite_master, jamais de SQL venu de la page) ; seules les routes GET.
// Colonnes sensibles masquées (jamais envoyées à la page) :
//   - tables d'accès entières (sessions, passkeys, push_abonnements) : tout, sauf quelques colonnes sans secret
//     (utilisateur, appareil, dates) ;
//   - partout : toute colonne dont le nom évoque un secret (hash, jeton, token, secret, mot de passe, clé, cookie, jwk,
//     endpoint, p256dh, auth…), dont users.hash ;
//   - dans les textes affichés : les secrets repérés par masquer() (clés d'API, jetons…) sont remplacés.
// Routes (session de l’utilisateur ; les agents n'ont pas de session et passent par /api/agent/*, jamais ici) :
//   GET /api/base/tables                         liste : nom, nombre de lignes, colonnes (masquées signalées)
//   GET /api/base/tables/<nom>?page=0&q=texte    aperçu de 50 lignes, recherche simple (LIKE sur les colonnes visibles)
import { DatabaseSync } from 'node:sqlite';
import { masquer } from './importeurs/secrets.mjs';

export const PAR_PAGE = 50;
export const TABLES_ACCES = new Set(['sessions', 'passkeys', 'push_abonnements']);
// Colonnes laissées visibles dans les tables d'accès : aucune ne permet de se connecter.
const VISIBLES_ACCES = new Set(['user_id', 'appareil', 'nom', 'via', 'cree', 'vu', 'exp', 'confiance_exp', 'enrol_exp', 'created_at', 'transports', 'compteur', 'rp_id', 'alg']);
const MOT_SECRET = /(^|_)(hash|hashs|jeton|jetons|token|secret|secrets|password|passwd|mot_de_passe|mdp|passe|phrase|cle|cles|key|apikey|api_key|cookie|cookies|jwk|endpoint|p256dh|auth|otp|totp|salt|sel|credential|credentials|signature|prive|privee)($|_)/i;
const MASQUE = '•••• masqué';
const CELLULE_MAX = 300;

export function colonneSensible(table, col) {
  if (TABLES_ACCES.has(table)) return !VISIBLES_ACCES.has(col);
  if (table === 'users' && /hash/i.test(col)) return true;
  return MOT_SECRET.test(col) && !/^(input|output|cache)_tokens$|^contexte_tokens$|^budget_tokens$|^tokens(_avant)?$|^plafond_tokens$/i.test(col); // compteurs de tokens : des nombres, pas des secrets
}

// Valeur affichable : texte coupé, secrets repérés masqués, blob résumé.
export function cellule(v) {
  if (v == null) return null;
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'number') return v;
  if (v instanceof Uint8Array) return `[données binaires, ${v.length} octets]`;
  const s = String(v);
  const t = masquer(s).texte;
  return t.length > CELLULE_MAX ? t.slice(0, CELLULE_MAX) + ` … (${t.length} caractères)` : t;
}

export function createBaseTables({ chemin, ouvrir = p => new DatabaseSync(p, { readOnly: true }) }) {
  let db = null;
  const D = () => { if (!db) { db = ouvrir(chemin); try { db.exec('PRAGMA query_only = ON'); } catch {} } return db; };
  const q = s => `"${String(s).replace(/"/g, '""')}"`;

  // Tables ordinaires (pas les tables internes de SQLite ni les tables d'ombre des index plein texte).
  function noms() {
    let l;
    try { l = D().prepare('PRAGMA table_list').all().filter(t => t.schema === 'main' && ['table', 'virtual'].includes(t.type)).map(t => t.name); }
    catch { l = D().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(t => t.name); }
    return l.filter(n => !/^sqlite_/.test(n) && !/_(data|idx|docsize|config|content)$/.test(n)).sort();
  }
  function colonnes(table) { return D().prepare(`PRAGMA table_info(${q(table)})`).all().map(c => ({ nom: c.name, type: c.type || '', masquee: colonneSensible(table, c.name) })); }
  function compter(table) { try { return Number(D().prepare(`SELECT COUNT(*) n FROM ${q(table)}`).get().n); } catch { return null; } }

  function lister() {
    return noms().map(n => ({ nom: n, lignes: compter(n), colonnes: colonnes(n).length, acces: TABLES_ACCES.has(n), masquees: colonnes(n).filter(c => c.masquee).map(c => c.nom) }));
  }

  function apercu(table, { page = 0, recherche = '' } = {}) {
    if (!noms().includes(table)) { const e = new Error('table inconnue'); e.status = 404; throw e; }
    const cols = colonnes(table);
    const visibles = cols.filter(c => !c.masquee);
    const r = String(recherche || '').trim().slice(0, 200);
    const where = r && visibles.length ? `WHERE ${visibles.map(c => `CAST(${q(c.nom)} AS TEXT) LIKE ? ESCAPE '\\'`).join(' OR ')}` : '';
    const args = where ? visibles.map(() => `%${r.replace(/[\\%_]/g, x => '\\' + x)}%`) : [];
    const p = Math.max(0, Math.min(1e6, Math.floor(Number(page) || 0)));
    const total = Number(D().prepare(`SELECT COUNT(*) n FROM ${q(table)} ${where}`).get(...args).n);
    // Plus récentes d'abord quand la table a un rowid ; sinon l'ordre de SQLite.
    const sel = cols.map(c => c.masquee ? `NULL AS ${q(c.nom)}` : q(c.nom)).join(', ');
    let lignes;
    try { lignes = D().prepare(`SELECT ${sel} FROM ${q(table)} ${where} ORDER BY rowid DESC LIMIT ? OFFSET ?`).all(...args, PAR_PAGE, p * PAR_PAGE); }
    catch { lignes = D().prepare(`SELECT ${sel} FROM ${q(table)} ${where} LIMIT ? OFFSET ?`).all(...args, PAR_PAGE, p * PAR_PAGE); }
    return {
      table, colonnes: cols, page: p, par_page: PAR_PAGE, total, pages: Math.max(1, Math.ceil(total / PAR_PAGE)), recherche: r,
      lignes: lignes.map(l => cols.map(c => c.masquee ? MASQUE : cellule(l[c.nom]))),
    };
  }

  return { lister, apercu, colonnes, fermer: () => { try { db?.close(); } catch {} db = null; } };
}

export function createRoutesBaseTables({ chemin, json, ouvrir }) {
  const bt = createBaseTables({ chemin, ouvrir });
  const routes = async function routes(req, res, url, U) {
    const p = url.pathname;
    if (p !== '/api/base/tables' && !p.startsWith('/api/base/tables/')) return false;
    if (!U || U.id !== 'proprio') { json(res, 403, { error: 'réservé au compte principal' }); return true; }
    if (req.method !== 'GET') { json(res, 405, { error: 'lecture seule : aucune modification de la base ici' }); return true; }
    try {
      if (p === '/api/base/tables') { json(res, 200, { tables: bt.lister(), par_page: PAR_PAGE }); return true; }
      let nom; try { nom = decodeURIComponent(p.slice('/api/base/tables/'.length)); } catch { nom = ''; }
      json(res, 200, bt.apercu(nom, { page: url.searchParams.get('page'), recherche: url.searchParams.get('q') }));
    } catch (e) { json(res, e.status || 400, { error: e.message }); }
    return true;
  };
  routes.bt = bt;
  return routes;
}
