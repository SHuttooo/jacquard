// Routes de l'interface : notifications du téléphone (Web Push) et préférences de la personne (dernier fil ouvert,
// ordre de la barre de gauche), les mêmes sur tous ses appareils.
// Découpage de server/index.mjs (amélioration autonome du 30/11, étape 4) : code des routes recopié tel quel, sans
// changement de comportement ; la route a répondu quand les en-têtes sont partis.


export function createRoutesTelephone({ push, notifPrefs, appareilDe, securite, db, owns, titreFil, ordreBarre, absence = null, runner = null, json, readBody }) {
  /** Rend true si la route a répondu (la réponse est partie), false sinon (route suivante dans server/index.mjs). */
  return async function routesTelephone(req, res, { p, q, U }) {
    let m;
    await (async () => {
    if (p === '/api/push' && req.method === 'GET') return json(res, 200, { cle: push.clePublique, abonnements: push.nb(req.user.id), appareils: push.appareils(req.user.id).map(({ endpoint, ...a }) => ({ ...a, moi: q('endpoint') === endpoint })), fin_apres_s: notifPrefs().fin_apres_s });
    if (p === '/api/push' && req.method === 'POST') { const b = await readBody(req); try { push.abonner(req.user.id, b.abonnement, appareilDe(req)); securite.audit(req, { action: 'push-abonne' }); return json(res, 200, { ok: true }); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (p === '/api/push' && req.method === 'DELETE') { const b = await readBody(req); return json(res, 200, { ok: true, retire: push.desabonner(req.user.id, b.endpoint) }); }
    if (p === '/api/push/test' && req.method === 'POST') {
      const r = await push.envoyer(req.user.id, { type: 'test', titre: 'Jacquard · notification de test', corps: `Envoyée depuis ${appareilDe(req)} à ${new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' })}`, url: '/#/attente', tag: 'test' });
      return json(res, 200, { ok: r.some(x => x.statut >= 200 && x.statut < 300), resultats: r });
    }
    // Mode absent (« je suis absent jusqu'à … », fiche 11) : même état sur téléphone et PC.
    if (p === '/api/absence' && req.method === 'GET' && absence) return json(res, 200, absence.lire(req.user.id));
    if (p === '/api/absence' && req.method === 'PUT' && absence) {
      const b = await readBody(req);
      try {
        if (b.actif === false || b.mode === 'off') {
          const r = absence.terminer(req.user.id, { auto: false });
          runner?.emit({ type: 'absence', user_id: req.user.id, ...r });
          securite.audit(req, { action: 'absence-fin', mises_de_cote: r.mises_de_cote.length });
          return json(res, 200, r);
        }
        const r = absence.activer(req.user.id, { mode: b.mode ?? null, jusqu: b.jusqu ?? null, duree_min: b.duree_min ?? null, raison: b.raison ?? null, source: 'reglage' });
        runner?.emit({ type: 'absence', user_id: req.user.id, ...r });
        securite.audit(req, { action: 'absence-debut', jusqu: r.jusqu || 'retour' });
        return json(res, 200, r);
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Interrupteur global « Notifications : marche / silencieux » (06/12) : même état sur le téléphone et le PC.
    if (p === '/api/push/silence' && req.method === 'GET') return json(res, 200, push.silence(req.user.id));
    if (p === '/api/push/silence' && req.method === 'PUT') { const b = await readBody(req); try { const r = push.reglerSilence(req.user.id, b.mode ?? null); securite.audit(req, { action: 'push-silence', mode: b.mode ?? 'off' }); return json(res, 200, r); } catch (e) { return json(res, 400, { error: e.message }); } }
    if (p === '/api/push/journal' && req.method === 'GET') return json(res, 200, push.journal(req.user.id, Math.min(100, Number(q('n')) || 20)));
    // « Reprendre là où j'étais » : dernier fil ouvert, gardé côté serveur (le même sur le PC et le téléphone).
    if (p === '/api/moi/dernier' && req.method === 'GET') { const r = db.raw.prepare(`SELECT project_id, thread_id, appareil, at FROM dernier_fil WHERE user_id = ?`).get(U.id); const t = r && db.getThread(r.thread_id); return json(res, 200, t && owns(U, t.project_id) ? { ...r, titre: titreFil(t.id) } : {}); }
    if (p === '/api/moi/dernier' && req.method === 'PUT') {
      const b = await readBody(req); const t = db.getThread(String(b.thread_id || ''));
      if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' });
      db.raw.prepare(`INSERT OR REPLACE INTO dernier_fil(user_id, project_id, thread_id, appareil, at) VALUES (?, ?, ?, ?, ?)`).run(U.id, t.project_id, t.id, appareilDe(req), new Date().toISOString());
      return json(res, 200, { ok: true });
    }
    // Barre de gauche modifiable : ordre choisi en glissant-déposant (le même sur tous les appareils).
    if (p === '/api/moi/ordre' && req.method === 'GET') return json(res, 200, ordreBarre.lire(U.id));
    if (p === '/api/moi/ordre' && req.method === 'PUT') { try { return json(res, 200, ordreBarre.ecrire(U.id, await readBody(req))); } catch (e) { return json(res, e.status || 400, { error: e.message }); } }
    })();
    return res.headersSent || res.writableEnded;
  };
}
