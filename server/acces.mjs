// Accès de Jacquard au PC, réglés dans le menu Mode de la barre de saisie (30/11, retour de l’utilisateur : « le menu Mode est trop
// lourd », « je veux gérer les accès au même endroit »). Quatre choix, comme les permissions de Claude Code :
//   aucun   : aucune commande sur le PC ;
//   projets : Documents\Projets seulement (le comportement d'avant, choix par défaut) ;
//   tout    : tout le PC sauf les zones toujours protégées (server/zones-protegees-pc.cjs) ;
//   perso   : les dossiers que l’utilisateur a ajoutés un par un.
// Les racines du NAS (config/local.yaml) sont seulement montrées, en lecture, sous « NAS ».
//
// Qui peut changer : UNIQUEMENT l’utilisateur, par un clic dans l'interface (session du compte principal). Ce clic EST l'accord.
//  - aucun outil MCP ni route /api/agent/… n'écrit ici ; un agent n'a ni session ni cookie ;
//  - une requête portant le jeton interne (outils, serveurs MCP, scripts lancés par un agent) ou un en-tête Authorization
//    est refusée net, même avec une session ;
//  - le réglage est gardé dans la base (data/jacquard.db), intouchable par les agents (config/protege.yaml) ;
//  - chaque changement est noté au journal d'audit.
// Application : le réglage part avec chaque travail donné à l'appli du PC (/api/pc/travail) ; l'exécuteur du PC
// (electron/executeur-pc.cjs) refuse tout dossier hors de ce réglage et, quoi qu'il reçoive, toute zone protégée.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ZONES, zoneDe } = require('./zones-protegees-pc.cjs');

export const PRESETS = ['aucun', 'projets', 'tout', 'perso'];
export const PRESET_DEFAUT = 'projets'; // tant que la proposition noyau (docs/propositions-noyau-acces.md) n'est pas acceptée
const MAX_DOSSIERS = 40;

/** Chemin Windows propre (C:\Users\x\Dossier), ou une erreur en français. */
export function normaliserCheminPC(brut) {
  let c = String(brut ?? '').trim().replace(/^["']|["']$/g, '').replace(/\//g, '\\').replace(/\\+/g, '\\');
  if (!c) throw new Error('chemin vide');
  if (c.length > 260) throw new Error('chemin trop long');
  if (/[\0<>|?*"]/.test(c)) throw new Error('caractère interdit dans le chemin');
  if (/^[a-z]:$/i.test(c)) c += '\\';
  if (!/^[a-z]:\\/i.test(c)) throw new Error('chemin absolu du PC attendu, par exemple C:\\Users\\Camille\\Documents');
  if (c.split('\\').some(x => x === '..' || x === '.')) throw new Error('« .. » interdit dans le chemin');
  c = c[0].toUpperCase() + c.slice(1);
  if (c.length > 3) c = c.replace(/\\+$/, '');
  if (/^C:\\$/i.test(c)) throw new Error('tout le disque C: : choisis plutôt « Tout le PC sauf zones dangereuses »');
  const z = zoneDe(c);
  if (z) throw new Error(`zone toujours protégée : ${z}`);
  return c;
}
const egal = (a, b) => a.toLowerCase() === b.toLowerCase();

/**
 * deps : { db (openDb), securite, json, readBody, racines (NAS, en lecture), dossierPC (Documents\Projets) }
 */
export function createAcces({ db, securite, json, readBody, racines = [], dossierPC = 'C:\\Users\\Camille\\Documents\\Projets', envPC = () => 'menu' }) {
  const R = db.raw;
  R.exec(`CREATE TABLE IF NOT EXISTS acces_pc (id INTEGER PRIMARY KEY CHECK (id = 1), preset TEXT NOT NULL, dossiers TEXT NOT NULL DEFAULT '[]', modifie_le TEXT, appareil TEXT)`);
  const defaut = normaliserCheminPC(dossierPC);
  const maison = defaut.split('\\').slice(0, 3).join('\\'); // C:\Users\Camille

  function lire() {
    const r = R.prepare(`SELECT * FROM acces_pc WHERE id = 1`).get();
    let dossiers = []; try { dossiers = JSON.parse(r?.dossiers || '[]').filter(d => d && typeof d.chemin === 'string'); } catch {}
    return { preset: PRESETS.includes(r?.preset) ? r.preset : PRESET_DEFAUT, dossiers, modifie_le: r?.modifie_le || null };
  }
  function ecrire(e, appareil) {
    R.prepare(`INSERT INTO acces_pc(id, preset, dossiers, modifie_le, appareil) VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET preset = excluded.preset, dossiers = excluded.dossiers, modifie_le = excluded.modifie_le, appareil = excluded.appareil`)
      .run(e.preset, JSON.stringify(e.dossiers), new Date().toISOString(), appareil || null);
    return lire();
  }

  /** Ce que l'appli du PC reçoit avec chaque travail. threadId : l'environnement « Fermé » (ou PC aucun) du fil coupe tout. */
  function pourPC(threadId = null) {
    let envFil = 'menu'; try { envFil = threadId ? envPC(threadId) : 'menu'; } catch { envFil = 'aucun'; }
    if (envFil === 'aucun') return { preset: 'aucun', dossiers: [], tout: false, defaut: null, environnement: true };
    const e = lire();
    const dossiers = e.preset === 'projets' ? [defaut] : e.preset === 'perso' ? e.dossiers.map(d => d.chemin) : [];
    return { preset: e.preset, dossiers, tout: e.preset === 'tout', defaut: e.preset === 'perso' ? (dossiers[0] || null) : e.preset === 'aucun' ? null : defaut };
  }
  /** Un dossier de travail est-il permis par le réglage (vue du serveur ; le PC revérifie de son côté) ? */
  function permis(chemin) {
    const e = pourPC();
    let c; try { c = normaliserCheminPC(chemin); } catch { return false; }
    if (e.tout) return true;
    return e.dossiers.some(d => egal(c, d) || c.toLowerCase().startsWith(d.toLowerCase().replace(/\\?$/, '\\')));
  }

  function vue() {
    const e = lire();
    return {
      preset: e.preset, defaut_preset: PRESET_DEFAUT, dossiers: e.dossiers, modifie_le: e.modifie_le,
      projets: defaut,
      suggestions: [['Projets', defaut], ['Documents',`${maison}\\Documents`], ['Bureau', `${maison}\\Desktop`], ['Téléchargements', `${maison}\\Downloads`], ['Images', `${maison}\\Pictures`], ['Vidéos', `${maison}\\Videos`], ['D:\\', 'D:\\']]
        .map(([nom, chemin]) => ({ nom, chemin })).filter(s => !e.dossiers.some(d => egal(d.chemin, s.chemin))),
      nas: racines.map(r => ({ nom: r.nom, chemin: r.reel || r.chemin, droit: r.droit })),
      zones: ZONES.map(z => z.nom),
    };
  }

  // Seul l’utilisateur, par l'interface. Rend un message de refus, ou null.
  function refusEcriture(req, U) {
    if (!U || U.id !== 'proprio') return 'réservé au compte principal';
    if (req.headers['x-jacquard-interne']) return 'les accès se changent seulement par un clic de l’utilisateur dans le menu Mode (jamais par un agent ni un outil)';
    if (req.headers.authorization || req.headers['x-jacquard-token'] || req.headers['x-agent-token']) return 'jeton d’agent refusé : les accès se changent seulement par un clic de l’utilisateur';
    return null;
  }

  async function routes(req, res, { p, U }) {
    if (p !== '/api/acces' && !p.startsWith('/api/acces/')) return false;
    if (req.method === 'GET' && p === '/api/acces') { json(res, 200, vue()); return true; }
    const refus = refusEcriture(req, U);
    if (refus) { securite.audit(req, { action: 'acces-refuse', raison: refus }); json(res, 403, { error: refus }); return true; }
    const b = (await readBody(req)) || {};
    const appareil = req.headers['tailscale-user-login'] || req.appareil || null;
    const e = lire();
    if (p === '/api/acces' && req.method === 'POST') {
      if (!PRESETS.includes(b.preset)) { json(res, 400, { error: 'choix inconnu : aucun, projets, tout ou perso' }); return true; }
      if (b.preset === 'perso' && !e.dossiers.length) { json(res, 400, { error: 'ajoute d’abord un dossier' }); return true; }
      ecrire({ ...e, preset: b.preset }, appareil);
      securite.audit(req, { action: 'acces-pc', preset: b.preset, avant: e.preset });
      json(res, 200, vue()); return true;
    }
    if (p === '/api/acces/dossiers' && (req.method === 'POST' || req.method === 'DELETE')) {
      let c; try { c = normaliserCheminPC(b.chemin); } catch (err) { json(res, 400, { error: err.message }); return true; }
      if (req.method === 'POST') {
        if (e.dossiers.length >= MAX_DOSSIERS) { json(res, 400, { error: `${MAX_DOSSIERS} dossiers au plus` }); return true; }
        const dossiers = e.dossiers.some(d => egal(d.chemin, c)) ? e.dossiers : [...e.dossiers, { chemin: c, ajoute_le: new Date().toISOString() }];
        // Ajouter un dossier = choisir « Personnalisé » (c'est la seule liste qui le contient).
        ecrire({ preset: b.activer === false ? e.preset : 'perso', dossiers }, appareil);
        securite.audit(req, { action: 'acces-pc-ajout', chemin: c });
      } else {
        const dossiers = e.dossiers.filter(d => !egal(d.chemin, c));
        // Plus aucun dossier en « Personnalisé » : on revient à Projets seulement (jamais à « tout »).
        ecrire({ preset: e.preset === 'perso' && !dossiers.length ? PRESET_DEFAUT : e.preset, dossiers }, appareil);
        securite.audit(req, { action: 'acces-pc-retrait', chemin: c });
      }
      json(res, 200, vue()); return true;
    }
    json(res, 404, { error: 'route inconnue' }); return true;
  }

  return { lire, pourPC, permis, vue, routes, refusEcriture };
}
