// Lot 4 (29/11/2026) : l'interface « à la Cursor / Claude Code » autour d'un tour de conversation.
//
//   - Point de restauration à chaque tour : revenir AVANT un message de l’utilisateur, conversation (la suite est archivée,
//     annulable, comme /rewind) et fichiers (copies prises avant chaque écriture : data/instantanes/index.jsonl, écrites
//     par le garde pour Claude et par server/outils-locaux.mjs pour les modèles locaux).
//   - Diff par fichier modifié pendant une réponse : avant = copie prise avant la première écriture de la réponse ;
//     après = copie prise avant l'écriture SUIVANTE du même fichier (réponse plus tardive), sinon le fichier actuel.
//   - Fils « à côté » (/side, comme Cursor) : une question posée à côté du fil, en lecture seule, dans un fil séparé
//     (caché de la barre) qui reçoit les derniers échanges du fil principal ; le fil principal n'est pas touché.
//
// Rien n'est supprimé : un fichier créé par un tour annulé est renommé (.annule-<date>), les messages sont masqués.
import { readFileSync, existsSync, statSync, writeFileSync, renameSync } from 'node:fs';
import { join, relative, isAbsolute, basename } from 'node:path';

export const OUTILS_ECRITURE = /^(Edit|Write|MultiEdit|NotebookEdit|ecrire_fichier)$/;
const MAX_FICHIER = 512 * 1024;   // au-delà, pas de diff (taille seule)
const MAX_LIGNES = 20000;          // idem en lignes (avant + après)
const MAX_D = 3000;                // nombre de différences au-delà duquel on montre « tout remplacé »

/** Lignes de data/instantanes/index.jsonl, dans l'ordre d'écriture (rang = position). */
export function lireInstantanes(dossier) {
  let t = ''; try { t = readFileSync(join(dossier, 'index.jsonl'), 'utf8'); } catch { return []; }
  const out = [];
  for (const l of t.split('\n')) { if (!l.trim()) continue; try { const x = JSON.parse(l); if (x?.id && x?.chemin) out.push({ ...x, rang: out.length }); } catch {} }
  return out;
}

// ---------- Diff ligne à ligne (Myers, O((N+M)·D)) ----------
const lignesDe = s => { if (s == null || s === '') return []; const l = String(s).split('\n'); if (l.at(-1) === '') l.pop(); return l; };

/**
 * Opérations [{ t: ' ' | '-' | '+', l: texte, a: n° avant | null, b: n° après | null }] (numéros à partir de 1).
 * null si les fichiers sont trop différents (au-delà de MAX_D différences) : l'appelant montre « tout remplacé ».
 */
export function diffLignes(avant, apres) {
  const a = lignesDe(avant), b = lignesDe(apres);
  // Début et fin communs retirés d'abord : le cas courant (quelques lignes changées) devient minuscule.
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0; while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const A = a.slice(p, a.length - s), B = b.slice(p, b.length - s);
  const milieu = myers(A, B);
  if (!milieu) return null;
  const ops = [];
  for (let i = 0; i < p; i++) ops.push({ t: ' ', l: a[i], a: i + 1, b: i + 1 });
  let ia = p, ib = p;
  for (const o of milieu) {
    if (o === ' ') { ops.push({ t: ' ', l: a[ia], a: ia + 1, b: ib + 1 }); ia++; ib++; }
    else if (o === '-') { ops.push({ t: '-', l: a[ia], a: ia + 1, b: null }); ia++; }
    else { ops.push({ t: '+', l: b[ib], a: null, b: ib + 1 }); ib++; }
  }
  for (let i = 0; i < s; i++) { ops.push({ t: ' ', l: a[ia], a: ia + 1, b: ib + 1 }); ia++; ib++; }
  return ops;
}
function myers(a, b) {
  const N = a.length, M = b.length, max = N + M;
  if (!max) return [];
  const off = max + 1, v = new Int32Array(2 * max + 3);
  const trace = [];
  let fin = -1;
  for (let d = 0; d <= Math.min(max, MAX_D); d++) {
    trace.push(v.slice(off - d - 1, off + d + 2)); // v avant l'étape d, pour k ∈ [-d-1, d+1]
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= N && y >= M) { fin = d; break; }
    }
    if (fin >= 0) break;
  }
  if (fin < 0) return null;
  const ops = [];
  let x = N, y = M;
  for (let d = fin; d >= 0; d--) {
    const vd = trace[d], at = k => vd[k + d + 1];
    const k = x - y;
    const pk = (k === -d || (k !== d && at(k - 1) < at(k + 1))) ? k + 1 : k - 1;
    const px = at(pk), py = px - pk;
    while (x > px && y > py) { ops.push(' '); x--; y--; }
    if (d > 0) ops.push(x === px ? '+' : '-');
    x = px; y = py;
  }
  return ops.reverse();
}

/** Regroupe les opérations en blocs (comme `diff -u`) avec `ctx` lignes de contexte autour des changements. */
export function blocsDiff(ops, ctx = 3) {
  const chg = []; ops.forEach((o, i) => { if (o.t !== ' ') chg.push(i); });
  if (!chg.length) return [];
  const blocs = [];
  let deb = Math.max(0, chg[0] - ctx), finB = Math.min(ops.length - 1, chg[0] + ctx);
  for (const i of chg.slice(1)) {
    if (i - ctx <= finB + 1) finB = Math.min(ops.length - 1, i + ctx);
    else { blocs.push(ops.slice(deb, finB + 1)); deb = Math.max(0, i - ctx); finB = Math.min(ops.length - 1, i + ctx); }
  }
  blocs.push(ops.slice(deb, finB + 1));
  return blocs.map(l => ({ a: l.find(o => o.a)?.a ?? 0, b: l.find(o => o.b)?.b ?? 0, lignes: l }));
}

const binaire = buf => buf.subarray(0, 8000).includes(0);
function lire(chemin) {
  try {
    if (!chemin || !existsSync(chemin)) return { existe: false, texte: '' };
    const st = statSync(chemin); if (!st.isFile()) return { existe: false, texte: '' };
    if (st.size > MAX_FICHIER) return { existe: true, trop_gros: true, taille: st.size, texte: '' };
    const buf = readFileSync(chemin);
    if (binaire(buf)) return { existe: true, binaire: true, taille: st.size, texte: '' };
    return { existe: true, texte: buf.toString('utf8') };
  } catch (e) { return { existe: false, erreur: e.message, texte: '' }; }
}

/** Remet des fichiers comme avant (du plus récent au plus ancien). Même règle que le bouton ↶ existant. */
export function remettre(lignes) {
  const faits = [];
  for (const x of [...lignes].sort((p, q) => q.rang - p.rang)) {
    try {
      if (x.existait && x.copie && existsSync(x.copie)) { writeFileSync(x.chemin, readFileSync(x.copie)); faits.push({ chemin: x.chemin, action: 'restauré' }); }
      else if (!x.existait && existsSync(x.chemin)) { renameSync(x.chemin, `${x.chemin}.annule-${Date.now()}`); faits.push({ chemin: x.chemin, action: 'mis de côté (créé après ce point)' }); }
    } catch (e) { faits.push({ chemin: x.chemin, action: `échec : ${e.message}` }); }
  }
  // Un même fichier écrit plusieurs fois : une seule ligne (son état final est celui de la copie la plus ancienne).
  const vus = new Map(); for (const f of faits) vus.set(f.chemin, f);
  return [...vus.values()];
}

export function createTours({ db, runner, root, projectDir = () => null, securite = null }) {
  const dossierSnap = join(root, 'data', 'instantanes');
  db.raw.exec(`CREATE TABLE IF NOT EXISTS fils_cote (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL, question TEXT, cree_le TEXT NOT NULL)`);

  const idsOutils = meta => { try { return (JSON.parse(meta || '{}').tools || []).map(o => o.id).filter(Boolean); } catch { return []; } };
  const relatif = (pid, chemin) => {
    const d = projectDir(pid);
    if (d) { const r = relative(d, chemin); if (r && !r.startsWith('..') && !isAbsolute(r)) return r.replace(/\\/g, '/'); }
    // Chantier (copie git du fil) : …/chantiers/<id>/<chemin dans le dépôt>
    const c = String(chemin).replace(/\\/g, '/').match(/\/chantiers\/[^/]+\/(.+)$/);
    return c ? c[1] : basename(chemin);
  };

  /** Fichiers modifiés par une réponse, avec avant / après et le diff. */
  function diffMessage(msg) {
    const t = db.getThread(msg.thread_id);
    const ids = new Set(idsOutils(msg.meta));
    const tout = lireInstantanes(dossierSnap);
    const miens = tout.filter(x => ids.has(x.id));
    const parChemin = new Map();
    for (const x of miens) { if (!parChemin.has(x.chemin)) parChemin.set(x.chemin, []); parChemin.get(x.chemin).push(x); }
    const fichiers = [];
    for (const [chemin, l] of parChemin) {
      const premier = l[0], dernier = l.at(-1);
      const avant = premier.existait ? lire(premier.copie) : { existe: false, texte: '' };
      // Après : copie prise avant la prochaine écriture de ce fichier par une AUTRE réponse, sinon le fichier actuel.
      const suivant = tout.find(x => x.rang > dernier.rang && x.chemin === chemin && !ids.has(x.id));
      const apres = suivant ? (suivant.existait ? lire(suivant.copie) : { existe: false, texte: '' }) : lire(chemin);
      const f = { chemin, rel: relatif(t?.project_id, chemin), ecritures: l.length, cree: !premier.existait, supprime: !apres.existe, etat: suivant ? 'modifié ensuite par une autre réponse : diff de cette réponse seule' : 'état actuel du fichier' };
      if (premier.existait && !avant.existe && !avant.trop_gros) f.note = 'copie d’avant introuvable';
      if (avant.binaire || apres.binaire) f.binaire = true;
      else if (avant.trop_gros || apres.trop_gros) f.trop_gros = true;
      else {
        const nA = lignesDe(avant.texte).length, nB = lignesDe(apres.texte).length;
        const ops = nA + nB > MAX_LIGNES ? null : diffLignes(avant.texte, apres.texte);
        if (!ops) { f.remplace = true; f.ajouts = nB; f.retraits = nA; }
        else { f.ajouts = ops.filter(o => o.t === '+').length; f.retraits = ops.filter(o => o.t === '-').length; f.blocs = blocsDiff(ops); }
      }
      fichiers.push(f);
    }
    return { message: msg.id, thread_id: msg.thread_id, fichiers };
  }

  /** Ce que coûte de revenir avant ce message de l’utilisateur : messages archivés et fichiers remis. */
  function apercuRestauration(msg) {
    const apres = db.raw.prepare(`SELECT MAX(id) id FROM messages WHERE thread_id = ? AND id < ? AND masque IS NULL`).get(msg.thread_id, msg.id)?.id ?? 0;
    const suite = db.raw.prepare(`SELECT id, role, meta FROM messages WHERE thread_id = ? AND id > ? AND masque IS NULL`).all(msg.thread_id, apres);
    const ids = new Set(suite.filter(x => x.role === 'assistant').flatMap(x => idsOutils(x.meta)));
    const lignes = lireInstantanes(dossierSnap).filter(x => ids.has(x.id));
    const t = db.getThread(msg.thread_id);
    const fichiers = [...new Map(lignes.map(x => [x.chemin, { chemin: x.chemin, rel: relatif(t?.project_id, x.chemin), action: x.existait ? 'remis comme avant' : 'mis de côté (créé après ce point)' }])).values()];
    return { apres, messages: suite.length, fichiers, lignes };
  }

  function restaurer(msg, { fichiers = true, req = null } = {}) {
    const t = db.getThread(msg.thread_id);
    if (runner.running.has(t.id)) { const e = new Error('une réponse est en cours : arrête-la d’abord'); e.code = 409; throw e; }
    const ap = apercuRestauration(msg);
    if (!ap.messages) { const e = new Error('rien à défaire après ce point'); e.code = 400; throw e; }
    const faits = fichiers ? remettre(ap.lignes) : [];
    const r = runner.filCtx.rewind(t.id, ap.apres, { fichiers: faits });
    try { securite?.audit?.(req, { action: 'restauration', fil: t.id, avant: msg.id, masques: r.masques, fichiers: faits.length }); } catch {}
    runner.emit({ type: 'thread', thread: db.getThread(t.id) });
    return { ok: true, retour: r.id, masques: r.masques, fichiers: faits, texte: msg.content };
  }

  // ---------- Fils à côté (/side) ----------
  const extrait = (s, n) => { s = String(s || '').replace(/\s+\n/g, '\n').trim(); return s.length > n ? s.slice(0, n) + ' […]' : s; };
  function contexteParent(parentId, n = 8) {
    const l = db.raw.prepare(`SELECT role, author, content FROM messages WHERE thread_id = ? AND masque IS NULL AND role IN ('user', 'assistant') AND content != '' ORDER BY id DESC LIMIT ?`).all(parentId, n).reverse();
    return l.map(m => `${m.author === 'proprio' ? 'L’utilisateur' : m.role === 'assistant' ? 'Agent' : 'Note'} : ${extrait(m.content, 1500)}`).join('\n\n');
  }
  function lancerCote(parent, { text, sel = 'auto', effort = null, author }) {
    const q = String(text || '').trim();
    if (!q) throw Object.assign(new Error('question vide'), { code: 400 });
    const t = db.createThread({ project_id: parent.project_id, title: `À côté · ${q.replace(/\s+/g, ' ').slice(0, 50)}`, kind: 'fil' });
    // Caché de la barre (archivé) : il vit dans le panneau « À côté » du fil principal.
    db.raw.prepare(`UPDATE threads SET archive = 1 WHERE id = ?`).run(t.id);
    db.raw.prepare(`INSERT INTO fils_cote(id, parent_id, question, cree_le) VALUES (?, ?, ?, ?)`).run(t.id, parent.id, q.slice(0, 500), new Date().toISOString());
    const ctx = contexteParent(parent.id);
    const consigne = `${ctx ? `(Question posée À CÔTÉ du fil « ${parent.title} ». Derniers échanges de ce fil, pour le contexte :)\n<<<\n${ctx}\n>>>\n\n` : ''}${q}`;
    lancerTour(t.id, consigne, { sel, effort, author });
    return db.getThread(t.id);
  }
  function lancerTour(threadId, text, { sel = 'auto', effort = null, author } = {}) {
    runner.runTurn({ thread: db.getThread(threadId), sel, text, effort, author, modeTour: 'question' }).catch(e => runner.emit({ type: 'error', thread_id: threadId, error: e.message }));
  }
  const listeCote = parentId => db.raw.prepare(`SELECT f.id, f.question, f.cree_le, t.title, (SELECT COUNT(*) FROM messages m WHERE m.thread_id = f.id AND m.role = 'assistant') reponses FROM fils_cote f JOIN threads t ON t.id = f.id WHERE f.parent_id = ? ORDER BY f.cree_le DESC LIMIT 30`).all(parentId)
    .map(x => ({ ...x, en_cours: runner.running.has(x.id) }));

  /** Routes /api/tours/… ; renvoie true si la requête est traitée. */
  async function routes(req, res, { p, q, U, owns, json, readBody }) {
    let m;
    const message = id => { const x = db.raw.prepare(`SELECT * FROM messages WHERE id = ?`).get(Number(id)); const t = x && db.getThread(x.thread_id); return t && owns(U, t.project_id) ? x : null; };
    if ((m = p.match(/^\/api\/tours\/messages\/(\d+)\/diff$/)) && req.method === 'GET') {
      const x = message(m[1]); if (!x) return json(res, 404, { error: 'message introuvable' }), true;
      return json(res, 200, diffMessage(x)), true;
    }
    if ((m = p.match(/^\/api\/tours\/messages\/(\d+)\/restauration$/)) && req.method === 'GET') {
      const x = message(m[1]); if (!x) return json(res, 404, { error: 'message introuvable' }), true;
      const { lignes, ...ap } = apercuRestauration(x);
      return json(res, 200, { ...ap, en_cours: runner.running.has(x.thread_id) }), true;
    }
    if ((m = p.match(/^\/api\/tours\/messages\/(\d+)\/restaurer$/)) && req.method === 'POST') {
      const x = message(m[1]); if (!x) return json(res, 404, { error: 'message introuvable' }), true;
      if (x.role !== 'user') return json(res, 400, { error: 'un point de restauration se prend avant un message de l’utilisateur' }), true;
      const b = await readBody(req).catch(() => ({}));
      try { return json(res, 200, restaurer(x, { fichiers: b.fichiers !== false, req })), true; }
      catch (e) { return json(res, e.code || 400, { error: e.message }), true; }
    }
    if (p === '/api/tours/cote' && req.method === 'GET') {
      const t = q('fil') && db.getThread(q('fil')); if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' }), true;
      return json(res, 200, { fils: listeCote(t.id) }), true;
    }
    if (p === '/api/tours/cote' && req.method === 'POST') {
      const b = await readBody(req);
      const t = b.fil && db.getThread(b.fil); if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' }), true;
      try {
        // Suite d'une question à côté déjà ouverte : même fil latéral, toujours en lecture seule.
        if (b.cote) {
          const c = db.raw.prepare(`SELECT * FROM fils_cote WHERE id = ? AND parent_id = ?`).get(String(b.cote), t.id);
          if (!c) return json(res, 404, { error: 'fil à côté introuvable' }), true;
          if (runner.running.has(c.id)) return json(res, 409, { error: 'une réponse est en cours à côté : attends sa fin' }), true;
          if (!String(b.text || '').trim()) return json(res, 400, { error: 'question vide' }), true;
          lancerTour(c.id, String(b.text).trim(), { sel: b.sel || 'auto', effort: b.effort || null, author: U.id });
          return json(res, 202, { ok: true, fil: c.id }), true;
        }
        const n = lancerCote(t, { text: b.text, sel: b.sel || 'auto', effort: b.effort || null, author: U.id });
        return json(res, 202, { ok: true, fil: n.id, titre: n.title }), true;
      } catch (e) { return json(res, e.code || 400, { error: e.message }), true; }
    }
    // Passer à un fil propre (handoff, comme Amp) : nouveau fil du même projet, avec un brouillon de reprise que l’utilisateur
    // relit avant d'envoyer (objectif, derniers échanges, fichiers touchés, n° du fil d'origine pour lire_fil).
    if (p === '/api/tours/handoff' && req.method === 'POST') {
      const b = await readBody(req).catch(() => ({}));
      const t = b.fil && db.getThread(b.fil); if (!t || !owns(U, t.project_id)) return json(res, 404, { error: 'fil introuvable' }), true;
      const n = db.createThread({ project_id: t.project_id, title: `Suite · ${String(t.title || '').replace(/^Suite · /, '').slice(0, 54)}`, hors_pilote: !!t.hors_pilote || !!db.filDeLigneePrivee?.(t) });
      const ids = new Set(db.raw.prepare(`SELECT meta FROM messages WHERE thread_id = ? AND masque IS NULL AND role = 'assistant'`).all(t.id).flatMap(x => idsOutils(x.meta)));
      const fichiers = [...new Set(lireInstantanes(dossierSnap).filter(x => ids.has(x.id)).map(x => relatif(t.project_id, x.chemin)))].slice(-15);
      const objectif = String(b.objectif || '').trim();
      const brouillon = `${objectif || 'Continue ce travail dans ce fil propre.'}\n\n(Reprise du fil « ${t.title} », n° ${t.id} : lis-le avec lire_fil si un détail te manque.)\n${fichiers.length ? `\nFichiers touchés dans ce fil : ${fichiers.join(', ')}\n` : ''}\nDerniers échanges :\n<<<\n${contexteParent(t.id, 6)}\n>>>`;
      try { securite?.audit?.(req, { action: 'handoff', de: t.id, vers: n.id }); } catch {}
      runner.emit({ type: 'thread', thread: n });
      return json(res, 201, { ok: true, fil: n.id, project_id: n.project_id, brouillon }), true;
    }
    return false;
  }

  return { routes, diffMessage, apercuRestauration, restaurer, lancerCote, listeCote };
}

/** Consignes des tours en lecture seule (Question, Plan), ajoutées à <etat_actuel> du tour. */
export const CONSIGNES_TOUR = {
  question: 'MODE QUESTION (lecture seule, choisi par l’utilisateur pour ce message) : tu réponds à sa question ; tu peux lire et chercher, mais tu ne modifies aucun fichier, ne lances aucune commande qui change quelque chose et ne délègues rien. Si une action serait utile, dis-la en une phrase sans la faire.',
  plan: 'MODE PLAN (lecture seule, choisi par l’utilisateur pour ce message) : tu lis et analyses ce qu’il faut, sans rien modifier ni lancer, puis tu proposes un plan. Écris le plan comme une liste NUMÉROTÉE (« 1. … », « 2. … »), une étape concrète par numéro (fichiers touchés, ce qui change, comment vérifier), 3 à 12 étapes, puis une ligne « Risques : … » si besoin. L’utilisateur commentera les étapes et cliquera « Continuer » pour que tu l’exécutes.',
};
