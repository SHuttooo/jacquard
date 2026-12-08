// Routes de l'exécuteur PC : association (depuis l'appli du PC : automatique, ou phrase retapée), état, relais du travail
// (jeton du PC), commandes lancées depuis un fil (server/commandes-pc.mjs).
// Découpage de server/index.mjs (amélioration autonome du 30/11, étape 5) : code des routes recopié tel quel, sans
// changement de comportement ; la route a répondu quand les en-têtes sont partis.
import { existsSync, mkdirSync, writeFileSync, renameSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';

// Association automatique (30/11, « pourquoi ce n'est pas automatique ? ») : l'appli Jacquard du PC, déjà connectée avec la
// session de l’utilisateur, s'associe toute seule après UN « Oui » sur le PC lui-même, sans phrase. Ce qui la rend sûre :
//  - seule l'appli de bureau y arrive : session du compte principal ouverte DANS l'appli (cookie HttpOnly), navigateur
//    Electron, en-tête x-jacquard-appli ; un agent n'a ni session ni cookie (ses routes sont /api/agent/…, jeton à part),
//    et une requête portant le jeton interne (outils, serveurs MCP) est refusée net ;
//  - seulement quand AUCUN PC n'est associé : elle ne peut jamais remplacer le PC en place (il faut d'abord le dissocier
//    dans Réglages › PC) ; quelques essais par heure au plus ;
//  - l'appli récente fabrique le jeton elle-même et n'envoie que son empreinte (sha256) : le jeton ne quitte pas le PC ;
//  - chaque commande garde sa carte d'accord (outil executer_sur_pc) ou sa confirmation (bouton Exécuter) ; tout est
//    noté au journal d'audit.
export const UA_APPLI = /\bElectron\//; // navigateur de l'appli de bureau
export function associationAppliRefusee(req, U, nomSession) {
  if (!U || U.id !== 'proprio') return 'réservé au compte principal (c’est son PC)';
  if (req.headers['x-jacquard-interne']) return 'association réservée à l’appli Jacquard du PC (jamais à un agent ni à un outil interne)';
  if (req.headers['x-jacquard-appli'] !== 'bureau' || !UA_APPLI.test(String(req.headers['user-agent'] || ''))) return 'association automatique réservée à l’appli Jacquard du PC';
  if (nomSession && !/appli bureau/.test(nomSession)) return 'cette connexion n’a pas été ouverte dans l’appli Jacquard du PC : associe depuis l’appli';
  return null;
}

/** Empreinte du garde de CE serveur (garde.mjs + regles.yaml), comme l'appli du PC la calcule pour le sien. */
export function empreinteGarde(root) {
  try { return createHash('sha256').update(readFileSync(join(root, 'server', 'garde.mjs'))).update(readFileSync(join(root, 'config', 'regles.yaml'))).digest('hex').slice(0, 16); } catch { return null; }
}
export function createRoutesPC({ PC, pcJetonOk, verifierEtatPC, cmdPC, securite, db, owns, appareilDe, json, readBody, acces = null, readRaw = null, reception = null, root = null, logAlerte = null }) {
  const EMPREINTE_GARDE = root ? empreinteGarde(root) : null;
  let essaisAuto = [];
  /** Rend true si la route a répondu (la réponse est partie), false sinon (route suivante dans server/index.mjs). */
  return async function routesPC(req, res, { p, U, url }) {
    let m;
    await (async () => {
    // Exécuteur PC : association (depuis l'appli du PC), état, et le relais du travail.
    if (p.startsWith('/api/pc/travail')) {
      if (!pcJetonOk(req.headers['x-pc-jeton'])) return json(res, 403, { error: 'jeton du PC invalide : réassocie le PC dans Réglages › PC' });
      PC.vu = Date.now(); if (/^(windows|ubuntu|linux)$/.test(String(req.headers['x-pc-os'] || ''))) PC.os = String(req.headers['x-pc-os']); else PC.os = 'windows';
      verifierEtatPC();
      // Capacités de l'appli du PC (x-pc-capacites) : une appli ancienne ne reçoit que les travaux des agents en PowerShell.
      PC.capacites = String(req.headers['x-pc-capacites'] || '').split(',').map(x => x.trim()).filter(x => /^[a-z][a-z0-9]{1,19}$/.test(x));
      // Mode jeu remonté par l'appli (en-tête x-pc-jeu, point C du 03/12) : pas de rejeu des gestes en attente pendant un jeu.
      // Appli plus ancienne (pas d'en-tête) : inconnu, traité comme « ne joue pas » (l'appli retient elle-même les travaux lourds).
      PC.jeu = req.headers['x-pc-jeu'] === '1';
      // Garde du PC à jour ? (07/12 soir) : empreinte de garde.mjs + regles.yaml du dossier de code du PC, comparée à celle du
      // NAS. En retard → une alerte au journal (une fois par empreinte) et « garde_a_jour: false » dans /api/pc.
      { const e = String(req.headers['x-pc-garde'] || ''); PC.garde = /^[0-9a-f]{16}$/.test(e) ? e : null;
        if (PC.garde && EMPREINTE_GARDE && PC.garde !== EMPREINTE_GARDE && PC.gardeSignale !== PC.garde) { PC.gardeSignale = PC.garde; try { logAlerte?.(`Le garde du PC n'est pas celui du NAS (empreinte ${PC.garde} ≠ ${EMPREINTE_GARDE}) : le dossier de code du PC est en retard, ses refus peuvent être faux. Aligne-le sur master.`); } catch {} } }
      if (p === '/api/pc/travail' && req.method === 'GET') {
        // Attente longue (?attente=N s, appli récente) : le travail part dès qu'il arrive, même depuis le téléphone.
        const t = await cmdPC.prochainAttente(PC.capacites, Number(url.searchParams.get('attente')) || 0);
        PC.vu = Date.now();
        // Accès choisis par l’utilisateur dans le menu Mode (server/acces.mjs) : l'appli du PC refuse tout dossier hors de ce réglage.
        return json(res, 200, t && t.id && acces ? { ...t, acces: acces.pourPC(cmdPC.lire?.(t.id)?.thread_id || null) } : t);
      }
      // Fichier d'un travail « telechargement » (accord B) : octets bruts, un fichier par requête, 50 Mo au plus.
      if ((m = p.match(/^\/api\/pc\/travail\/(\d+)\/fichier$/)) && req.method === 'POST') {
        if (!readRaw || !reception) return json(res, 404, { error: 'réception non configurée' });
        let donnees; try { donnees = await readRaw(req, 50 * 1024 * 1024); } catch (e) { return json(res, 413, { ok: false, error: e.message }); }
        const r = cmdPC.recevoirFichier(Number(m[1]), url.searchParams.get('nom'), donnees, { dossier: reception });
        return json(res, r.ok ? 200 : 400, r);
      }
      // Fichier à déposer sur le PC (pc_deposer_fichier, lot 3) : préparé par le serveur dans <réception>/depot-<id>.
      if ((m = p.match(/^\/api\/pc\/travail\/(\d+)\/depot$/)) && req.method === 'GET') {
        const t = cmdPC.lire?.(Number(m[1])); const f = reception ? join(reception, `depot-${Number(m[1])}`) : null;
        if (!t || t.origine !== 'pc_outil' || t.statut !== 'en_cours' || !f || !existsSync(f)) return json(res, 404, { error: 'aucun dépôt en cours pour ce travail' });
        res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(readFileSync(f)); return;
      }
      if ((m = p.match(/^\/api\/pc\/travail\/(\d+)$/)) && req.method === 'POST') {
        const b = await readBody(req);
        return json(res, 200, cmdPC.retour(Number(m[1]), b));
      }
      return json(res, 404, { error: 'route inconnue' });
    }
    if (p === '/api/pc' && req.method === 'GET') return json(res, 200, { associe: existsSync(PC.fichier), en_ligne: Date.now() - PC.vu < 20000, vu: PC.vu ? new Date(PC.vu).toISOString() : null, os: PC.os, capacites: PC.capacites, garde_a_jour: PC.garde && EMPREINTE_GARDE ? PC.garde === EMPREINTE_GARDE : null });
    if (p.startsWith('/api/pc/commande') && await cmdPC.routes({ req, res, p, U, readBody, json, owns, threadDe: id => db.getThread(id), appareil: appareilDe(req) })) return;
    if (p === '/api/pc/associer' && req.method === 'POST') {
      // Ancienne association (jeton donné à la page) : phrase retapée. L'appli du PC passe désormais par /api/pc/associer-appli.
      if (!securite.confiance(req)) return json(res, 403, { error: 'associer un PC demande de retaper ta phrase', confiance: true });
      const jeton = randomBytes(32).toString('base64url');
      mkdirSync(resolve(PC.fichier, '..'), { recursive: true });
      writeFileSync(PC.fichier, createHash('sha256').update(jeton).digest('hex'), { mode: 0o600 });
      securite.audit(req, { action: 'pc-associe' });
      verifierEtatPC();
      return json(res, 200, { jeton }); // montré une seule fois, gardé par l'appli du PC
    }
    if (p === '/api/pc/associer-appli' && req.method === 'POST') {
      const refus = associationAppliRefusee(req, U, req.sessionNom);
      if (refus) { securite.audit(req, { action: 'pc-associe-auto-refuse', raison: refus }); return json(res, 403, { error: refus }); }
      if (existsSync(PC.fichier)) return json(res, 409, { error: 'un PC est déjà associé : dissocie-le d’abord dans Réglages › PC', deja: true });
      const t = Date.now(); essaisAuto = essaisAuto.filter(x => t - x < 3600e3);
      if (essaisAuto.length >= 6) return json(res, 429, { error: 'trop d’essais d’association en une heure' });
      essaisAuto.push(t);
      const b = await readBody(req);
      // Appli récente : seulement l'empreinte du jeton qu'elle garde. Appli installée plus ancienne : le jeton lui est donné
      // une fois (la page le remet aussitôt à l'appli, comme l'association d'avant).
      const empreinte = /^[0-9a-f]{64}$/.test(String(b?.empreinte || '')) ? String(b.empreinte) : null;
      const jeton = empreinte ? null : randomBytes(32).toString('base64url');
      mkdirSync(resolve(PC.fichier, '..'), { recursive: true });
      writeFileSync(PC.fichier, empreinte || createHash('sha256').update(jeton).digest('hex'), { mode: 0o600 });
      securite.audit(req, { action: 'pc-associe', via: 'appli-bureau', jeton_reste_sur_pc: !!empreinte });
      verifierEtatPC();
      return json(res, 200, empreinte ? { ok: true } : { ok: true, jeton });
    }
    if (p === '/api/pc' && req.method === 'DELETE') { try { renameSync(PC.fichier, PC.fichier + '.revoque'); } catch {} securite.audit(req, { action: 'pc-dissocie' }); verifierEtatPC(); return json(res, 200, { ok: true }); }
    })();
    return res.headersSent || res.writableEnded;
  };
}
