// Routes de l'interface : versions de Jacquard et mises à jour (Appliquer, noyau, file d'intégration, déploiement, retour).
// Seule l'interface (clic de l’utilisateur) appelle ces routes ; les agents n'ont aucun outil pour le faire.
// Découpage de server/index.mjs (amélioration autonome du 30/11, étape 3) : code des routes recopié tel quel, sans
// changement de comportement ; la route a répondu quand les en-têtes sont partis (y compris un refus de refusOccupee).
import { createHash } from 'node:crypto';
import { listerBranches, archiverBranche } from './branches-anciennes.mjs'; // #33

export function createRoutesMisesAJour({ versions, promo, maj, redemAuto, securite, json, readBody, refusOccupee, majOccupee, redemarrerApres, redemarrerPlusTard }) {
  /** Rend true si la route a répondu (la réponse est partie), false sinon (route suivante dans server/index.mjs). */
  return async function routesMisesAJour(req, res, { p, U }) {
    let m;
    await (async () => {
    if (p === '/api/versions' && req.method === 'GET') return json(res, 200, versions.etat());
    // Empreinte du diff des fichiers de sécurité : « Appliquer » exige celle du diff que l’utilisateur a eu sous les yeux.
    if (p === '/api/versions/diff-securite' && req.method === 'GET') { const diff = versions.diffSecurite(); return json(res, 200, { diff, empreinte: createHash('sha256').update(diff).digest('hex').slice(0, 16) }); }
    if (p === '/api/versions/preparer' && req.method === 'POST') return json(res, 200, versions.preparer());
    if (p === '/api/versions/appliquer' && req.method === 'POST') {
      // Seule l'interface (clic de l’utilisateur) appelle ceci ; les agents n'ont aucun outil pour le faire.
      const b = await readBody(req);
      if (!securite.confiance(req)) return json(res, 403, { error: 'la mise à jour de Jacquard demande de retaper ta phrase', confiance: true });
      if (b.confirmation !== 'oui') return json(res, 400, { error: 'confirmation manquante' });
      const sens = versions.etat().suivante.fichiers_securite || [];
      // Fichiers de sécurité touchés : la relecture est obligatoire, et elle doit porter sur le diff actuel (pas un ancien).
      if (sens.length && b.relu !== createHash('sha256').update(versions.diffSecurite()).digest('hex').slice(0, 16)) return json(res, 409, { error: 'la mise à jour touche des fichiers de sécurité : relis leur diff (il a peut-être changé depuis) puis coche « J\'ai relu »', fichiers: sens });
      if (refusOccupee(res)) return;
      securite.audit(req, { alerte: 'mise à jour appliquée', fichiers_securite: sens });
      // Tâche asynchrone (l'interface ne gèle plus) ; un second clic reçoit « déjà en cours », jamais rejoué.
      // Partie hors noyau : tests, essai de démarrage, déploiement, santé ; partie noyau : application séparée (phrase).
      try { return json(res, 202, promo.appliquer({ source: 'next', note: String(b.note || ''), majeure: !!b.majeure, par: U.id, marquerMajeure: n => versions.marquerMajeure(n) })); }
      catch (e) { return json(res, e.code || 500, { error: e.message, tache: e.tache }); }
    }
    if (p === '/api/versions/tache' && req.method === 'GET') return json(res, 200, promo.etatTache() || {});
    if (p === '/api/mises-a-jour/promotion' && req.method === 'GET') return json(res, 200, promo.etat());
    if ((m = p.match(/^\/api\/mises-a-jour\/noyau\/(N\d+)\/reconstruit$/)) && req.method === 'POST') {
      try { const r = promo.marquerReconstruit(m[1]); securite.audit(req, { action: 'image reconstruite', id: m[1] }); return json(res, 200, r); }
      catch (e) { return json(res, e.code || 500, { error: e.message }); }
    }
    if ((m = p.match(/^\/api\/mises-a-jour\/noyau\/(N\d+)\/(valider|refuser)$/)) && req.method === 'POST') {
      // Le noyau exige toujours la phrase ÉCRITE (pas la confiance de 10 minutes) : elle sert aussi à signer la demande.
      const b = await readBody(req);
      try {
        const r = m[2] === 'refuser' ? promo.refuserNoyau(m[1]) : promo.validerNoyau({ id: m[1], phrase: String(b.phrase || ''), user: U.id });
        securite.audit(req, { alerte: m[2] === 'refuser' ? 'noyau refusé' : 'noyau validé', id: m[1] });
        if (r.deploiement?.redemarrer) { json(res, 200, { ...r, redemarrage: maj.redemarrageAuto() ? 'automatique' : 'a_faire' }); redemarrerPlusTard(r.deploiement.id); return; }
        return json(res, 200, r);
      } catch (e) { if (e.code === 401) securite.audit(req, { action: 'noyau-phrase-echec', id: m[1] }); return json(res, e.code || 500, { error: e.message }); }
    }
    // ----- Mises à jour (banc A21) : file d'intégration, déploiement groupé, retour arrière, journal -----
    if (p === '/api/mises-a-jour' && req.method === 'GET') return json(res, 200, { ...maj.etat(), auto: redemAuto.etat(), occupee: majOccupee() });
    if (p === '/api/mises-a-jour/branches' && req.method === 'GET') return json(res, 200, maj.branches());
    // #33 : vieilles branches (Avancé) : âge, fusionnée ou non (repliées au-delà de 7 jours), archivage par renommage.
    if (p === '/api/mises-a-jour/branches/anciennes' && req.method === 'GET') { try { return json(res, 200, listerBranches({ git: maj.git, tryGit: maj.tryGit, base: maj.conf().base })); } catch (e) { return json(res, 500, { error: e.message }); } }
    if (p === '/api/mises-a-jour/branches/archiver' && req.method === 'POST') {
      // Seule l'interface (clic de l’utilisateur) appelle ceci ; renommage en archive/…, jamais de suppression.
      const b = await readBody(req);
      if (refusOccupee(res)) return;
      try { const r = archiverBranche({ git: maj.git, tryGit: maj.tryGit, nom: b.nom, base: maj.conf().base }); securite.audit(req, { action: 'branche archivée', de: r.de, vers: r.vers, commit: r.commit }); return json(res, 200, r); }
      catch (e) { return json(res, e.code || 500, { error: e.message }); }
    }
    if (p === '/api/mises-a-jour/diff-securite' && req.method === 'GET') return json(res, 200, maj.diffSecuritePret());
    if (p === '/api/mises-a-jour/integrer' && req.method === 'POST') {
      const b = await readBody(req);
      if (refusOccupee(res)) return;
      try { const r = maj.integrer({ branches: b.branches || [], base: b.base || undefined }); securite.audit(req, { action: 'integration', branches: b.branches }); return json(res, 200, r); }
      catch (e) { return json(res, e.code || 500, { error: e.message }); }
    }
    if ((p === '/api/mises-a-jour/deployer' || p === '/api/mises-a-jour/revenir') && req.method === 'POST') {
      // Seule l'interface (clic de l’utilisateur) appelle ceci ; les agents n'ont aucun outil pour le faire.
      const b = await readBody(req);
      if (!securite.confiance(req)) return json(res, 403, { error: 'la mise à jour de Jacquard demande de retaper ta phrase', confiance: true });
      if (b.confirmation !== 'oui') return json(res, 400, { error: 'confirmation manquante' });
      if (refusOccupee(res)) return;
      let r;
      if (p.endsWith('deployer')) {
        // La file d'intégration passe par la même porte qu'« Appliquer » : le noyau est séparé, jamais fusionné ici.
        if (maj.diffSecurite('HEAD', 'integration').fichiers.length && b.relu !== maj.diffSecuritePret().empreinte) return json(res, 409, { error: 'ce lot touche des fichiers de sécurité : relis leur diff puis confirme' });
        try { securite.audit(req, { alerte: 'déploiement (file)' }); return json(res, 202, promo.appliquer({ source: 'integration', note: String(b.note || ''), par: U.id })); }
        catch (e) { return json(res, e.code || 500, { error: e.message }); }
      }
      try { r = maj.revenir({ base: !!b.base, par: U.id }); }
      catch (e) { return json(res, e.code || 500, { error: e.message, fichiers: e.fichiers, hote: e.hote }); }
      securite.audit(req, { alerte: p.endsWith('deployer') ? 'déploiement' : 'retour arrière', id: r.id, decision: r.decision, securite: r.securite });
      return redemarrerApres(res, r);
    }
    })();
    return res.headersSent || res.writableEnded;
  };
}
