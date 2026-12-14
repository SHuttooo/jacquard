// Routes de l'interface pour la messagerie unifiée (server/messagerie.mjs). Compte principal seulement (ses mails).
//   GET  /api/messagerie[?requete=&compte=&canal=&max=&demo=1]  boîte unifiée (perso + pro, Discord « bientôt ») + brouillons liés
//   GET  /api/messagerie/<compte>/<id>[?demo=1]                  un message en entier
//   POST /api/messagerie/brouillon { compte, id, texte, citer }   réponse préparée → ligne « envois » EN ATTENTE (carte à valider)
// AUCUNE route d'envoi ici : l'envoi reste POST /api/envois/:id { decision: 'envoyer' } (clic de l’utilisateur sur la carte,
// session de l'interface, phrase de confiance depuis le téléphone). Les agents n'ont pas de session : ils ne peuvent appeler
// ni ces routes ni /api/envois ; leur seul geste est proposer_envoi (avec reponse_a), qui crée la même carte.
import { sourceGmail, sourceSimulee, sourceDiscord, boiteUnifiee, preparerReponse } from './messagerie.mjs';

// comptes : liste d'identifiants OU fonction qui la rend (les comptes se choisissent dans Réglages, rien n'est codé en dur).
// noterEmpreinte (garde, 29/11) : empreinte du contenu figé de la carte (server/accords-exterieurs.mjs), notée à la création ;
// l'envoi (POST /api/envois/:id) n'envoie que si la carte affichée porte encore cette empreinte.
export function createRoutesMessagerie({ gmail, comptes = () => gmail.comptes(), db, owns, emit, readBody, json, audit = () => {}, journal = () => {}, noterEmpreinte = () => null }) {
  const ids = () => (typeof comptes === 'function' ? comptes() : comptes);
  const sources = demo => [...(demo ? ['perso', 'pro'] : ids()).map(c => (demo ? sourceSimulee(c) : sourceGmail(gmail, c))), sourceDiscord()];
  const projetDe = (U, voulu) => [voulu, U.racine, 'jacquard'].find(p => p && owns(U, p)) || db.raw.prepare('SELECT id FROM projects').all().map(r => r.id).find(p => owns(U, p)) || null;
  const brouillonsDe = U => db.raw.prepare(`SELECT * FROM envois WHERE reponse_a IS NOT NULL ORDER BY id DESC LIMIT 200`).all().filter(e => owns(U, e.project_id))
    .map(e => { let r = null; try { r = JSON.parse(e.reponse_a); } catch {} if (e.statut === 'en_attente' && !e.empreinte) e.empreinte = noterEmpreinte(e.id); return { id: e.id, empreinte: e.empreinte || null, statut: e.statut, compte: e.compte, destinataires: e.destinataires, cc: e.cc, pieces_jointes: e.pieces_jointes, objet: e.objet, texte: e.texte, resultat: e.resultat, created_at: e.created_at, decided_at: e.decided_at, project_id: e.project_id, thread_id: e.thread_id, reponse_a: r }; });

  // Renvoie true si la route a répondu, false sinon.
  return async function routes(req, res, url, U) {
    const p = url.pathname;
    if (!p.startsWith('/api/messagerie')) return false;
    if (!U || U.id !== 'proprio') { json(res, 403, { error: 'messagerie : réservé au compte principal' }); return true; }
    const q = k => url.searchParams.get(k);
    const demo = q('demo') === '1';
    let m;
    if (p === '/api/messagerie' && req.method === 'GET') {
      try {
        const r = await boiteUnifiee(sources(demo), { requete: q('requete') || '', max: Math.min(Number(q('max')) || 25, 50), compte: q('compte') || null, canal: q('canal') || null });
        json(res, 200, { ...r, demo, brouillons: demo ? [] : brouillonsDe(U) });
      } catch (e) { json(res, 500, { error: e.message }); }
      return true;
    }
    if ((m = p.match(/^\/api\/messagerie\/([a-z0-9][a-z0-9_-]{0,31})\/([A-Za-z0-9_-]{1,200})$/)) && req.method === 'GET') {
      const s = sources(demo).find(x => x.canal === 'gmail' && x.compte === m[1]);
      if (!s) { json(res, 404, { error: `compte inconnu : ${m[1]}` }); return true; }
      try { json(res, 200, { ...(await s.lire(m[2])), demo }); } catch (e) { json(res, e.code === 'non_connecte' || e.code === 'client_absent' ? 409 : 400, { error: e.message, code: e.code || null }); }
      return true;
    }
    if (p === '/api/messagerie/brouillon' && req.method === 'POST') {
      const b = await readBody(req);
      if (demo || b.demo) { json(res, 400, { error: 'démonstration : aucun brouillon n’est créé (connecte un compte dans Réglages › Messagerie)' }); return true; }
      if (!ids().includes(b.compte)) { json(res, 400, { error: `compte inconnu : ${b.compte} (comptes : ${ids().join(', ') || 'aucun'})` }); return true; }
      const pid = projetDe(U, b.projet);
      if (!pid) { json(res, 400, { error: 'aucun projet où ranger le brouillon' }); return true; }
      let f;
      try { f = preparerReponse(await sourceGmail(gmail, b.compte).lire(String(b.id || '')), { texte: String(b.texte || ''), citer: b.citer !== false }); }
      catch (e) { json(res, e.code === 'non_connecte' || e.code === 'client_absent' || e.code === 'expire' ? 409 : 400, { error: e.message, code: e.code || null }); return true; }
      const r = db.raw.prepare(`INSERT INTO envois(project_id, thread_id, canal, destinataires, cc, objet, texte, raison, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(pid, null, 'gmail', f.destinataires.slice(0, 500), '', f.objet, f.texte, 'réponse préparée par l’utilisateur dans la messagerie', new Date().toISOString());
      db.raw.prepare(`UPDATE envois SET compte = ?, pieces_jointes = '[]', reponse_a = ? WHERE id = ?`).run(f.compte, JSON.stringify(f.reponse_a), r.lastInsertRowid);
      noterEmpreinte(r.lastInsertRowid); // contenu figé de la carte (garde)
      const e = db.raw.prepare(`SELECT * FROM envois WHERE id = ?`).get(r.lastInsertRowid);
      emit({ type: 'envoi', project_id: pid, envoi: e });
      audit(req, { action: 'messagerie-brouillon', envoi: e.id, a: e.destinataires });
      journal(pid, `Réponse préparée #${e.id} à ${e.destinataires} (${f.compte}) — brouillon en attente de validation`);
      json(res, 200, { ok: true, envoi: e, note: 'Brouillon prêt : rien n’est parti. Relis-le, puis Envoyer, Mettre en brouillon Gmail ou Décliner.' });
      return true;
    }
    json(res, 404, { error: 'route de messagerie inconnue' });
    return true;
  };
}
