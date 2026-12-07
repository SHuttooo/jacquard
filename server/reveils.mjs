// Réveils par événement (lot E, 30/11) : un fil qui attend ne boucle plus et ne sonde plus. Il le dit au serveur avec
// l'outil existant programmer_rappel, puis termine son tour ; le serveur le réveille :
//   - à une heure (quand, déjà là depuis le 26/11 : table rappels) ;
//   - quand une CONDITION est remplie (attendre) : fin d'un autre fil ({ fil }), réponse de l’utilisateur à une demande
//     ({ reponse: 'Q12' }), fin d'une tâche ({ tache }) ; « quand » est alors le délai maximal (30 jours par défaut) ;
//   - « mettre de côté avec rappel » (de_cote: true, quand: 'dans 3 jours') : le fil est marqué « de côté » (badge dans la
//     liste), et l’utilisateur est rappelé à l'heure dite dans ce fil.
// Vérifié toutes les 30 s par server/index.mjs (verifier), sans appel de modèle : seul le réveil lance un tour.
// Pas de nouvel outil (un outil nouveau doit être connu du garde, qui est du noyau) : programmer_rappel est étendu.
import { statutFinTour } from './statut-tour.mjs';

export const DELAI_MAX_ATTENTE_J = 30;

export function initReveils(db) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS rappels (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, thread_id TEXT NOT NULL, quand TEXT NOT NULL, texte TEXT NOT NULL, agir INTEGER NOT NULL DEFAULT 0, fait INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`);
  const cols = db.raw.prepare(`PRAGMA table_info(rappels)`).all().map(c => c.name);
  if (!cols.includes('condition')) db.raw.exec(`ALTER TABLE rappels ADD COLUMN condition TEXT`);
  if (!cols.includes('de_cote')) db.raw.exec(`ALTER TABLE rappels ADD COLUMN de_cote INTEGER NOT NULL DEFAULT 0`);
  const ct = db.raw.prepare(`PRAGMA table_info(threads)`).all().map(c => c.name);
  if (!ct.includes('de_cote_jusqua')) db.raw.exec(`ALTER TABLE threads ADD COLUMN de_cote_jusqua TEXT`);
}

/** « quand » : date ISO (heure de Paris sans fuseau) ou « dans N minutes|heures|jours » → Date, ou null. */
export function lireQuand(q, now = Date.now()) {
  q = String(q || '').trim();
  if (!q) return null;
  const rel = q.match(/^dans\s+(\d+)\s*(min|mn|minute|minutes|h|heure|heures|j|jour|jours|semaine|semaines)$/i);
  if (rel) return new Date(now + Number(rel[1]) * ({ min: 60e3, mn: 60e3, minute: 60e3, minutes: 60e3, h: 3600e3, heure: 3600e3, heures: 3600e3, j: 86400e3, jour: 86400e3, jours: 86400e3, semaine: 7 * 86400e3, semaines: 7 * 86400e3 })[rel[2].toLowerCase()]);
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(q)) { const d = new Date(q); return isNaN(d) ? null : d; }
  const u = new Date(`${q}${q.length <= 16 ? ':00' : ''}Z`);
  if (isNaN(u)) return null;
  const off = new Date(u.toLocaleString('en-US', { timeZone: 'Europe/Paris' })) - new Date(u.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(u - off);
}

/** Condition d'attente donnée par l'agent → { condition } (forme propre) ou { error }. */
export function lireAttente(a) {
  if (a == null || a === '') return {};
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { const q = a.match(/^Q?(\d+)$/i); if (q) a = { reponse: q[1] }; else return { error: 'attendre : { fil: "<id du fil>" }, { reponse: "Q12" } ou { tache: 12 }' }; } }
  if (typeof a !== 'object' || Array.isArray(a)) return { error: 'attendre : un objet' };
  const cles = Object.keys(a).filter(k => a[k] != null && a[k] !== '');
  if (cles.length !== 1) return { error: 'attendre : UNE condition : { fil: "<id du fil>" }, { reponse: "Q12" } ou { tache: 12 }' };
  const k = cles[0], v = a[k];
  if (k === 'fil') return /^[\w-]{4,80}$/.test(String(v)) ? { condition: { fil: String(v) } } : { error: 'attendre.fil : id du fil (rendu par lancer_fil ou lister_fils)' };
  if (k === 'reponse') { const m = String(v).match(/^Q?(\d+)$/i); return m ? { condition: { reponse: Number(m[1]) } } : { error: 'attendre.reponse : numéro de la demande (Q12)' }; }
  if (k === 'tache') { const m = String(v).match(/^#?(\d+)$/); return m ? { condition: { tache: Number(m[1]) } } : { error: 'attendre.tache : numéro de la tâche (#12)' }; }
  return { error: `attendre : condition inconnue « ${k} » (fil, reponse ou tache)` };
}

/** La condition est-elle remplie ? → phrase qui le dit (pour le réveil), ou null. */
export function conditionRemplie(c, { db, runner, depuis = '1970' }) {
  const R = db.raw;
  if (c?.fil) {
    const t = db.getThread(c.fil);
    if (!t) return `le fil ${c.fil} n'existe plus`;
    if (runner.running.has(t.id)) return null;
    try { if (R.prepare(`SELECT 1 FROM orch_file WHERE thread_id = ?`).get(t.id)) return null; } catch {}
    const der = R.prepare(`SELECT content, meta, created_at FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 1`).get(t.id);
    if (!der || der.created_at < depuis) return null;
    const st = statutFinTour(der);
    if (st.suite) return null;
    return `le fil « ${t.title} » a fini (${st.titre.toLowerCase()}) : ${String(st.ligne || '').slice(0, 300)}`;
  }
  if (c?.reponse) {
    let d = null; try { d = R.prepare(`SELECT id, titre, statut, reponse FROM demandes WHERE id = ?`).get(c.reponse); } catch {}
    if (!d) return `la demande Q${c.reponse} n'existe plus`;
    if (d.statut === 'ouverte') return null;
    return `Q${d.id} (« ${String(d.titre).slice(0, 120)} ») : ${d.statut}${d.reponse ? ` — ${String(d.reponse).slice(0, 300)}` : ''}`;
  }
  if (c?.tache) {
    let k = null; try { k = R.prepare(`SELECT id, titre, etat FROM tasks WHERE id = ?`).get(c.tache); } catch {}
    if (!k) return `la tâche #${c.tache} n'existe plus`;
    if (!['fait', 'bloque', 'alerte', 'annule', 'echec'].includes(k.etat)) return null;
    return `la tâche #${k.id} (« ${String(k.titre).slice(0, 120)} ») est « ${k.etat} »`;
  }
  return null;
}
const decrireCondition = c => c?.fil ? `la fin du fil ${c.fil}` : c?.reponse ? `la réponse de l’utilisateur à Q${c.reponse}` : c?.tache ? `la fin de la tâche #${c.tache}` : '?';
const heureParis = d => d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris' });

/**
 * Outil programmer_rappel (route /api/agent/rappel) : lister, annuler, heure, condition, mise de côté.
 * Rend { status, corps } pour la route.
 */
export function programmerReveil({ db, runner, b = {}, proprio = 'proprio', th = null, from = null, now = Date.now() }) {
  const R = db.raw;
  if (b.annuler) { R.prepare(`UPDATE rappels SET fait = 2 WHERE id = ? AND owner = ?`).run(Number(b.annuler), proprio); return { status: 200, corps: { ok: true } }; }
  if (b.lister) return { status: 200, corps: R.prepare(`SELECT id, quand, texte, agir, condition, de_cote FROM rappels WHERE fait = 0 AND owner = ? ORDER BY quand`).all(proprio).map(r => ({ ...r, condition: r.condition ? JSON.parse(r.condition) : undefined })) };
  if (!th) return { status: 400, corps: { error: 'pas de fil : un réveil se programme depuis un fil' } };
  const att = lireAttente(b.attendre);
  if (att.error) return { status: 400, corps: { error: att.error } };
  let quand = lireQuand(b.quand, now);
  if (b.quand && !quand) return { status: 400, corps: { error: 'heure invalide : donne une date ISO (ex. 2026-11-26T08:00, heure de Paris) ou « dans 2 heures », « dans 3 jours »' } };
  if (att.condition && !quand) quand = new Date(now + DELAI_MAX_ATTENTE_J * 86400e3); // délai maximal d'attente
  if (!quand) return { status: 400, corps: { error: 'il faut « quand » (heure ou « dans 3 jours ») ou « attendre » (une condition)' } };
  if (quand < now - 60e3) return { status: 400, corps: { error: 'cette heure est déjà passée' } };
  if (att.condition?.fil && att.condition.fil === th) return { status: 400, corps: { error: 'attendre.fil : un autre fil que celui-ci' } };
  const deCote = !!b.de_cote;
  const agir = att.condition ? 1 : b.agir ? 1 : 0; // une attente par condition réveille toujours le fil (il a une suite à faire)
  const texte = String(b.texte || (deCote ? 'Reprendre ce fil mis de côté' : att.condition ? `Suite après ${decrireCondition(att.condition)}` : '')).slice(0, 1000);
  if (!texte) return { status: 400, corps: { error: 'texte : le rappel (ou l’action à faire)' } };
  const r = R.prepare(`INSERT INTO rappels(owner, thread_id, quand, texte, agir, fait, created_at, condition, de_cote) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`)
    .run(proprio, th, quand.toISOString(), texte, agir, new Date(now).toISOString(), att.condition ? JSON.stringify(att.condition) : null, deCote ? 1 : 0);
  const t = db.getThread(th);
  if (deCote) { R.prepare(`UPDATE threads SET de_cote_jusqua = ? WHERE id = ?`).run(quand.toISOString(), th); runner.emit?.({ type: 'thread', thread: db.getThread(th) }); }
  const quoi = att.condition ? `Attente de ${decrireCondition(att.condition)} (au plus jusqu'au ${heureParis(quand)})` : deCote ? `Fil mis de côté jusqu'au ${heureParis(quand)}` : `Réveil programmé pour ${heureParis(quand)}`;
  runner.logActivity?.({ project_id: from || t?.project_id, thread_id: th, agent: 'jacquard', texte: `${quoi} : ${texte.slice(0, 80)}` });
  const info = att.condition ? `Termine ton tour maintenant (ne boucle pas, ne sonde pas) : Jacquard te réveillera dans ce fil dès ${decrireCondition(att.condition)}.`
    : deCote ? 'Fil mis de côté : termine ton tour en une ligne ; l’utilisateur sera rappelé ici à l’heure dite.'
      : agir ? 'Termine ton tour : à l’heure dite, tu seras relancé dans ce fil pour faire l’action.' : 'Rappel noté.';
  return { status: 200, corps: { ok: true, id: Number(r.lastInsertRowid), quand: heureParis(quand), ...(att.condition ? { attendre: att.condition } : {}), ...(deCote ? { de_cote: true } : {}), info } };
}

/**
 * Passage du vérificateur (toutes les 30 s) : réveils dus (heure) et conditions remplies. Rend la liste des réveils faits.
 * notifier(owner, n), titreFil(tid), lienFil(pid, tid) : ceux de server/index.mjs.
 */
export function verifierReveils({ db, runner, notifier = () => {}, titreFil = () => 'Fil', lienFil = () => '', now = Date.now() }) {
  const R = db.raw, faits = [];
  const iso = new Date(now).toISOString();
  const candidats = R.prepare(`SELECT * FROM rappels WHERE fait = 0 AND (quand <= ? OR condition IS NOT NULL) ORDER BY id`).all(iso);
  for (const r of candidats) {
    let cond = null; try { cond = r.condition ? JSON.parse(r.condition) : null; } catch {}
    const remplie = cond ? conditionRemplie(cond, { db, runner, depuis: r.created_at }) : null;
    const du = r.quand <= iso;
    if (cond && !remplie && !du) continue;
    if (!R.prepare(`UPDATE rappels SET fait = 1 WHERE id = ? AND fait = 0`).run(r.id).changes) continue; // un seul gagnant
    const t = db.getThread(r.thread_id); if (!t) continue;
    if (r.de_cote) { R.prepare(`UPDATE threads SET de_cote_jusqua = NULL WHERE id = ?`).run(t.id); runner.emit({ type: 'thread', thread: db.getThread(t.id) }); }
    const texte = cond
      ? (remplie ? `⏰ Réveil : ${remplie}\n(Tu attendais ${decrireCondition(cond)} : ${r.texte}. Fais la suite, puis rends le résultat.)`
        : `⏰ Réveil : délai d'attente atteint, ${decrireCondition(cond)} n'est toujours pas arrivée.\n(${r.texte}. Décide de la suite : relancer, prévenir l’utilisateur, ou arrêter.)`)
      : `⏰ Rappel : ${r.texte}`;
    if (r.agir) {
      if (runner.running.has(t.id)) runner.enqueue(t, texte, 'auto', 'jacquard');
      else runner.runTurn({ thread: t, sel: 'auto', author: 'jacquard', text: cond ? texte : `${texte}\n(Réveil programmé : fais ce qui était prévu, puis rends compte en quelques lignes.)` }).catch(() => {});
    } else { const m = db.addMessage({ thread_id: t.id, role: 'user', author: 'jacquard', content: texte }); runner.emit({ type: 'message', thread_id: t.id, project_id: t.project_id, message: m }); }
    try { notifier(r.owner || 'proprio', { type: 'rappel', titre: `${cond ? 'Réveil' : 'Rappel'} · ${titreFil(t.id)}`, corps: cond ? (remplie || 'délai d’attente atteint') : r.texte, url: lienFil(t.project_id, t.id), tag: `fil-${t.id}`, thread_id: t.id }); } catch {}
    runner.logActivity?.({ project_id: t.project_id, thread_id: t.id, agent: 'jacquard', texte: texte.split('\n')[0].slice(0, 200) });
    faits.push({ id: r.id, fil: t.id, condition: cond, remplie: !!remplie, du });
  }
  return faits;
}
