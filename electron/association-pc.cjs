// Association automatique de ce PC à Jacquard (appli de bureau, 30/11/2026).
//
// « Pourquoi il faut aller dans Réglages › PC › Associer ? » : l'appli du PC, déjà connectée avec la session de l’utilisateur,
// s'associe toute seule au démarrage, après UN « Oui » demandé sur le PC lui-même (fenêtre de Windows), sans phrase.
//  - le jeton est fabriqué ICI et ne quitte jamais le PC : le serveur ne reçoit que son empreinte (sha256) ;
//  - la demande part du processus principal de l'appli, avec le cookie de session de l'appli (route
//    /api/pc/associer-appli : réservée à l'appli de bureau, refusée aux agents et aux outils internes, et seulement quand
//    aucun PC n'est associé : elle ne remplace jamais le PC en place) ;
//  - « Non, ne plus demander » est retenu (fichier pc-association-refusee) ; Réglages › PC › Associer reste possible ;
//  - chaque commande garde sa carte d'accord ou sa confirmation : l'association ne donne aucun droit de plus.
// Code sans Electron (dialogue, cookie et fetch injectés) : testé par scripts/test-pc-auto.mjs avec une appli simulée.
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

/**
 * o = { origin, jetonFichier, refusFichier, cookie: async () => 'jacquard_session=…' | null, userAgent,
 *       confirmer: async () => 'oui' | 'plus-tard' | 'non', apres?: () => void, fetch?, journal?: (ligne) => void }
 * Renvoie { tenter({ demande }) } ; tenter rend { etat, detail? } avec etat ∈
 *   deja (ce PC a déjà son jeton) | refuse (L’utilisateur a dit « ne plus demander ») | non-connecte | autre-pc (un PC est déjà
 *   associé : le dissocier d'abord) | plus-tard | non | associe | erreur.
 * demande = true : clic sur « Associer ce PC » (Réglages) : on repose la question même après « ne plus demander ».
 */
function creerAssociation(o) {
  const f = o.fetch || fetch;
  const noter = l => { try { o.journal?.(l); } catch {} };
  let enCours = null;
  const entetes = cookie => ({ cookie, 'user-agent': o.userAgent || '', 'x-jacquard-client': '1', 'x-jacquard-appli': 'bureau', 'content-type': 'application/json' });

  async function tenter1({ demande = false } = {}) {
    if (fs.existsSync(o.jetonFichier) && !demande) return { etat: 'deja' };
    if (!demande && fs.existsSync(o.refusFichier)) return { etat: 'refuse' };
    const cookie = await o.cookie();
    if (!cookie) return { etat: 'non-connecte' };
    let e;
    try {
      const r = await f(`${o.origin}/api/pc`, { headers: entetes(cookie), signal: AbortSignal.timeout(15000) });
      if (r.status === 401) return { etat: 'non-connecte' };
      e = await r.json();
      if (!r.ok) return { etat: 'erreur', detail: e?.error || `HTTP ${r.status}` };
    } catch (err) { return { etat: 'erreur', detail: `Jacquard injoignable : ${err.message}` }; }
    if (e.associe) return { etat: 'autre-pc', detail: 'un PC est déjà associé : dissocie-le d’abord dans Réglages › PC' };
    const choix = await o.confirmer();
    if (choix === 'non') { try { fs.writeFileSync(o.refusFichier, new Date().toISOString()); } catch {} noter({ etape: 'association', choix }); return { etat: 'non' }; }
    if (choix !== 'oui') return { etat: 'plus-tard' };
    const jeton = crypto.randomBytes(32).toString('base64url');
    const empreinte = crypto.createHash('sha256').update(jeton).digest('hex');
    try {
      const r = await f(`${o.origin}/api/pc/associer-appli`, { method: 'POST', headers: entetes(cookie), body: JSON.stringify({ empreinte }), signal: AbortSignal.timeout(15000) });
      const j = await r.json().catch(() => ({}));
      if (r.status === 409 && j.deja) return { etat: 'autre-pc', detail: j.error };
      if (!r.ok) return { etat: 'erreur', detail: j.error || `HTTP ${r.status}` };
    } catch (err) { return { etat: 'erreur', detail: `Jacquard injoignable : ${err.message}` }; }
    fs.writeFileSync(o.jetonFichier, jeton, { mode: 0o600 });
    try { fs.rmSync(o.refusFichier, { force: true }); } catch {}
    noter({ etape: 'association', choix: 'oui', resultat: 'associe' });
    try { o.apres?.(); } catch {}
    return { etat: 'associe' };
  }
  // Une seule question à la fois (démarrage, cookie qui change, clic dans Réglages).
  return { tenter: (opts = {}) => enCours || (enCours = tenter1(opts).finally(() => { enCours = null; })) };
}

module.exports = { creerAssociation };
