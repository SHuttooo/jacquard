// Avis de l’utilisateur sur chaque réponse (02/12, « il faut pouvoir mettre ça aussi dans Jacquard [👍 / 👎 sous une réponse, comme
// Claude], et il faudrait souvent demander à l'utilisateur s'il a aimé le travail … et/ou en déduire de ses prochaines
// réponses », puis « ça serait bien de pouvoir mettre une note sur 5 plutôt que pouce en haut ou en bas »). Une seule place :
// meta.avis du message de Jacquard = { etoiles (1 à 5, au bouton), note (sens : 4-5 → 1, 3 → 0, 1-2 → -1), source, … }.
//   - bouton : 1 à 5 étoiles sous la réponse (≤ 3 : « qu'est-ce qui n'allait pas ? ») ; recliquer la même étoile retire ;
//   - deduit : le message suivant de l’utilisateur dans le fil (merci / parfait → 👍 ; critique, « refais », même demande redite
//     → 👎 ; il enchaîne sur autre chose sans reproche → neutre). Un avis donné au bouton n'est jamais remplacé par une
//     déduction.
// Où ça sert : chaque note de 1 ou 2 étoiles (ou 3 avec un commentaire), et chaque critique déduite, devient un retour pour Jacquard Évolution (boîte « Retours →
// Évolution », que le Pilote traite la nuit) ; les étoiles nourrissent le classement vivant (modèles, skills, rôles
// du fil) ; bilan() résume les avis (Réglages › Évolution, et Évolution lui-même via /api/avis/bilan).
import { CRITIQUE, MERCI } from './classement.mjs';
import { mots, jaccard } from './auto-amelioration.mjs';

const uneLigne = (t, n) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Avis déduit du message de l’utilisateur qui suit une réponse. → { note: 1 | -1 | 0, raison } ; precedent = son message d'avant. */
export function deduireAvis(texte, precedent = '') {
  const t = String(texte || '').trim();
  if (!t) return null;
  if (CRITIQUE.test(t)) return { note: -1, raison: `critique : « ${uneLigne(t, 80)} »` };
  const a = mots(precedent), b = mots(t);
  if (precedent && a.size >= 3 && b.size >= 3 && jaccard(a, b) >= 0.6) return { note: -1, raison: 'même demande redite' };
  if (MERCI.test(t)) return { note: 1, raison: `remerciement : « ${uneLigne(t, 60)} »` };
  return { note: 0, raison: 'enchaîne sans reproche' };
}

/** Faut-il lui demander son avis sous cette réponse ? (fin d'un travail : fichiers produits ou montrés, fil terminé, assez long) */
export function demanderAvis({ meta = {}, contenu = '', derniere = true, etatFil = null } = {}) {
  if (!derniere || meta.avis) return false;
  const tools = Array.isArray(meta.tools) ? meta.tools : [];
  const produit = tools.some(t => !t.error && /^(Write|Edit|MultiEdit|NotebookEdit)$|ecrire_fichier|modifier_fichier|convertir_document|generer_image|afficher_fichier|video_monter|diagramme|animation_rendre|livrer_chantier/.test(String(t.name || '')));
  return !!(produit || meta.montres?.length || ['done', 'review_ready', 'termine', 'a_relire'].includes(etatFil) || String(contenu).length > 1200);
}

export function createAvis({ db, retours = null, classement = null, emit = () => {}, maintenant = () => new Date().toISOString() }) {
  const lire = id => db.raw.prepare(`SELECT id, thread_id, role, author, content, meta, created_at FROM messages WHERE id = ?`).get(Number(id));
  const metaDe = m => { try { return JSON.parse(m?.meta || '{}') || {}; } catch { return {}; } };
  const reponseJacquard = m => m && m.role === 'assistant' && m.author !== 'verificateur';

  /** Pose (ou retire : etoiles 0 au bouton) l'avis d'une réponse. → { ok, avis } | { ok: false, error }
   *  Bouton : etoiles 1 à 5 (note 1 / -1 accepté aussi : 5 / 1 étoile). Déduit : note seule. */
  function poser(message_id, { etoiles = null, note = null, commentaire = '', source = 'bouton', raison = '', envoyer = false } = {}) {
    const m = lire(message_id);
    if (!reponseJacquard(m)) return { ok: false, error: 'seules les réponses de Jacquard se notent' };
    const t = db.getThread(m.thread_id);
    const meta = metaDe(m);
    let e = etoiles == null ? null : Math.round(Number(etoiles));
    if (source === 'bouton' && e == null && note != null) e = Number(note) > 0 ? 5 : Number(note) < 0 ? 1 : 0;
    if (e != null && (!Number.isFinite(e) || e < 0 || e > 5)) return { ok: false, error: 'note : de 1 à 5 étoiles (0 pour retirer)' };
    const n = e != null ? (e >= 4 ? 1 : e === 3 ? 0 : e > 0 ? -1 : 0) : Number(note) > 0 ? 1 : Number(note) < 0 ? -1 : 0;
    if (source === 'deduit' && meta.avis?.source === 'bouton') return { ok: true, avis: meta.avis, garde: true };
    const avant = meta.avis || null;
    if (source === 'bouton' && !e) delete meta.avis;
    else meta.avis = { ...(e ? { etoiles: e } : {}), note: n, source, le: maintenant(), ...(commentaire ? { commentaire: uneLigne(commentaire, 600) } : {}), ...(raison ? { raison: uneLigne(raison, 160) } : {}),
      ...(avant?.transmis && avant.etoiles === e && !commentaire ? { transmis: true } : {}) };
    db.raw.prepare(`UPDATE messages SET meta = ? WHERE id = ?`).run(JSON.stringify(meta), m.id);
    emit({ type: 'message_maj', thread_id: m.thread_id, project_id: t?.project_id, id: m.id });
    // Classement vivant : le bouton seul (les critiques et merci y sont déjà lus par server/classement.mjs). 5 ★ pèse plus que 4.
    if (source === 'bouton' && e && avant?.etoiles !== e && n && t && !t.incognito) { try { classement?.signalFil?.(t.id, n > 0 ? { pos: e === 5 ? 1.5 : 1, raison: `avis ${e} ★` } : { neg: e === 1 ? 1.5 : 1, raison: `avis ${e} ★` }); } catch {} }
    // Jacquard Évolution : 1-2 ★ (ou 3 ★ avec un commentaire) = une fiche par réponse, envoyée avec son commentaire : quand il
    // l'écrit, quand il ferme la ligne sans rien écrire (envoyer), ou à son message suivant. Une critique déduite y va déjà.
    if (source === 'bouton' && aTransmettre(meta.avis) && (commentaire || envoyer)) transmettre(m, t, meta);
    return { ok: true, avis: meta.avis || null };
  }
  const aTransmettre = a => !!a && a.source === 'bouton' && (a.etoiles <= 2 || (a.etoiles === 3 && !!a.commentaire));
  function transmettre(m, t, meta) {
    if (!t || !retours?.signaler || !meta.avis || meta.avis.transmis) return;
    try {
      const e = meta.avis.etoiles;
      retours.signaler({ source: 'avis', titre: `Réponse notée ${e}/5 par l’utilisateur dans « ${uneLigne(t.title || 'fil', 60)} »`, commentaire: meta.avis.commentaire || '', constat: `Réponse #${m.id} : ${uneLigne(m.content, 400)}`,
        gravite: e <= 2 && meta.avis.commentaire ? 'genant' : 'idee', project_id: t.project_id, thread_id: t.id, message_id: m.id, signal: `avis:m${m.id}`, origine: 'proprio' });
      meta.avis.transmis = true;
      db.raw.prepare(`UPDATE messages SET meta = ? WHERE id = ?`).run(JSON.stringify(meta), m.id);
    } catch {}
  }

  /** Message de l’utilisateur → avis déduit sur la dernière réponse de Jacquard qui le précède (si pas encore notée au bouton). */
  function surMessage(ev) {
    const m = ev?.message;
    if (!m || m.role !== 'user' || m.author !== 'proprio' || !m.thread_id) return null;
    const t = db.getThread(m.thread_id); if (!t || t.incognito) return null;
    const prec = db.raw.prepare(`SELECT id, role, author, content, meta FROM messages WHERE thread_id = ? AND id < ? AND masque IS NULL ORDER BY id DESC LIMIT 12`).all(m.thread_id, Number(m.id) || 1e15);
    const rep = prec.find(x => x.role === 'user' && x.author === 'proprio') ? prec.slice(0, prec.findIndex(x => x.role === 'user' && x.author === 'proprio')).find(reponseJacquard) : prec.find(reponseJacquard);
    if (!rep) return null;
    const avantMoi = prec.find(x => x.role === 'user' && x.author === 'proprio');
    const d = deduireAvis(m.content, avantMoi?.content || '');
    if (!d) return null;
    if (metaDe(rep).avis?.source === 'bouton') { const r = lire(rep.id), mm = metaDe(r); if (aTransmettre(mm.avis)) transmettre(r, t, mm); return null; }
    return poser(rep.id, { note: d.note, source: 'deduit', raison: d.raison });
  }

  /** Bilan des avis (24 h par défaut) : comptes et derniers 👎 avec leur commentaire. Rien d'un fil incognito. */
  function bilan({ depuis_h = 24 } = {}) {
    const depuis = new Date(Date.now() - depuis_h * 3600e3).toISOString();
    const l = db.raw.prepare(`SELECT m.id, m.thread_id, m.meta, t.title, t.project_id FROM messages m JOIN threads t ON t.id = m.thread_id WHERE m.role = 'assistant' AND m.meta LIKE '%"avis"%' AND (t.incognito IS NULL OR t.incognito = 0)`).all()
      .map(x => ({ ...x, avis: metaDe(x).avis })).filter(x => x.avis && x.avis.le >= depuis);
    const c = (src, n) => l.filter(x => (!src || x.avis.source === src) && x.avis.note === n).length;
    return {
      depuis_h, total: l.length,
      etoiles: (() => { const b = l.filter(x => x.avis.source === 'bouton' && x.avis.etoiles); const r = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }; for (const x of b) r[x.avis.etoiles]++; return { ...r, moyenne: b.length ? Math.round(10 * b.reduce((s, x) => s + x.avis.etoiles, 0) / b.length) / 10 : null, nombre: b.length }; })(),
      deduit: { positif: c('deduit', 1), negatif: c('deduit', -1), neutre: c('deduit', 0) },
      satisfaction: (c(null, 1) + c(null, -1)) ? Math.round(100 * c(null, 1) / (c(null, 1) + c(null, -1))) : null,
      negatifs: l.filter(x => x.avis.note < 0 || (x.avis.etoiles === 3 && x.avis.commentaire)).slice(-20).map(x => ({ message_id: x.id, fil: x.title, projet: x.project_id, source: x.avis.source, ...(x.avis.etoiles ? { etoiles: x.avis.etoiles } : {}), pourquoi: x.avis.commentaire || x.avis.raison || '' })),
    };
  }
  return { poser, surMessage, bilan };
}
