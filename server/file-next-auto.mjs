// Branches vertes → file next, d'elles-mêmes (03/12, rapport de l'essai réel, souci 10 et les 3 branches vertes du jour) :
// « rien ne livre ni ne propose la mise en service de ce qui est vert ». Ici les chantiers de jacquard-next lancés à la main
// (les lots du Pilote passent par server/pilote-evolution.mjs) :
//   - fin de tour d'un chantier avec les tests relancés par Jacquard VERTS (évènement « chantier_vert » de server/runner.mjs)
//     et des commits absents de next → lot dans la file (branche, commit, fiche citée, tests) ;
//   - livrer_chantier réussi → idem (le code est dans next, il attend sa mise en service) ;
//   - rattrapage régulier : chantiers avec des commits à livrer dont le dernier tour contrôlé était vert (meta fin.tests)
//     APRÈS leur dernier commit (cas des branches vertes d'avant ce module).
// Jamais de déploiement ni de prise de main : le lot attend « ok next » comme les autres (deployer_next inchangé).
// Hors noyau. Aucun modèle, aucun réseau.
import { execFileSync } from 'node:child_process';
import { brancheDe, PROJET_CHANTIERS } from './chantiers.mjs';

/** Première fiche (12 caractères hexadécimaux) citée dans ces textes. Pur. */
export function ficheCitee(...textes) {
  for (const t of textes) { const m = String(t || '').match(/(?:^|[^0-9a-f])([0-9a-f]{12})(?![0-9a-f])/); if (m) return m[1]; }
  return null;
}
/** Dernier verdict des tests relancés par Jacquard dans un fil (messages du plus récent au plus ancien). Pur. */
export function dernierVerdictTests(messages) {
  for (const m of messages || []) {
    let meta = m.meta; if (typeof meta === 'string') { try { meta = JSON.parse(meta); } catch { meta = null; } }
    const t = meta?.fin?.tests;
    if (t === 'vert' || t === 'rouge') return { verdict: t, le: m.created_at };
  }
  return null;
}

/**
 * fileNext : instance de server/file-next.mjs ; root : dépôt (les branches chantier/<fil> y sont) ; estLotPilote(th) :
 * vrai si le fil est un lot du Pilote (il passe par le Pilote) ; chantiers : server/chantiers.mjs (état pour le rattrapage).
 */
export function createFileNextAuto({ db, fileNext, root, chantiers = null, estLotPilote = () => false, journal = () => {}, emit = () => {},
  git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }).trim() }) {
  const tryGit = a => { try { return git(a); } catch { return null; } };
  const branchePour = id => chantiers?.branchePour?.(id) || brancheDe(id);
  const fil = id => { try { return db.getThread(id); } catch { return null; } };
  const premierMessage = th => { try { return db.raw.prepare(`SELECT content FROM messages WHERE thread_id = ? AND role = 'user' ORDER BY id LIMIT 1`).get(th)?.content || ''; } catch { return ''; } };

  function proposer(thread_id, { tests = [], origine = 'chantier_vert', exigerAvance = true } = {}) {
    const t = fil(thread_id);
    if (!t || t.project_id !== PROJET_CHANTIERS) return { ok: false, rien: true, raison: 'pas un chantier de jacquard-next' };
    if (estLotPilote(thread_id)) return { ok: false, rien: true, raison: 'lot du Pilote (proposé par le Pilote)' };
    const branche = branchePour(thread_id);
    const commit = tryGit(['rev-parse', '--verify', '--quiet', branche]);
    if (!commit) return { ok: false, rien: true, raison: `branche ${branche} introuvable` };
    if (exigerAvance && !Number(tryGit(['rev-list', '--count', `next..${branche}`]) || 0)) return { ok: false, rien: true, raison: 'aucun commit absent de next' };
    const r = fileNext.proposerVert({ titre: String(t.title || `Chantier ${branche}`).slice(0, 160), branche, commit, fiche: ficheCitee(t.title, premierMessage(thread_id)), tests, thread_id, project_id: t.project_id, origine });
    if (r?.ok && !r.deja && !r.deja_passe) { journal(`File next : ${branche} (${String(commit).slice(0, 8)}) ${r.maj ? 'mis à jour' : 'proposé'} d'office (${origine})`); emit({ type: 'file-next' }); }
    return r;
  }

  /** Bus : fin de tour d'un chantier aux tests verts (« chantier_vert »), ou livrer_chantier réussi (« chantier_livre » : le
   *  code est dans next, il attend sa mise en service). */
  function observer(ev) {
    if (!ev?.thread_id || !['chantier_vert', 'chantier_livre'].includes(ev.type)) return null;
    try { return ev.type === 'chantier_vert' ? proposer(ev.thread_id, { tests: ev.tests || [], origine: 'chantier_vert' }) : proposer(ev.thread_id, { origine: 'livrer_chantier', exigerAvance: false }); }
    catch (e) { journal(`File next : chantier vert non proposé (${e.message})`); return null; }
  }
  const apresLivraison = thread_id => observer({ type: 'chantier_livre', thread_id });

  /** Rattrapage : chantiers en avance sur next dont le dernier contrôle de tests est vert et postérieur au dernier commit. */
  function rattraper() {
    const out = [];
    let liste = []; try { liste = chantiers?.etat?.().chantiers || []; } catch {}
    for (const c of liste) {
      if (!(c.commits_a_livrer > 0) || !c.fil) continue;
      const t = db.raw.prepare(`SELECT id FROM threads WHERE project_id = ? AND id LIKE ? LIMIT 1`).get(PROJET_CHANTIERS, `${String(c.fil).replace(/[^\w-]/g, '')}%`);
      if (!t || estLotPilote(t.id)) continue;
      const msgs = db.raw.prepare(`SELECT meta, created_at FROM messages WHERE thread_id = ? AND meta IS NOT NULL ORDER BY id DESC LIMIT 40`).all(t.id);
      const v = dernierVerdictTests(msgs);
      const dateCommit = tryGit(['log', '-1', '--format=%cI', branchePour(t.id)]);
      if (v?.verdict !== 'vert' || !dateCommit || Date.parse(v.le) < Date.parse(dateCommit)) continue;
      const r = proposer(t.id, { origine: 'rattrapage' });
      if (r?.ok && !r.deja && !r.deja_passe) out.push({ fil: t.id, lot: r.lot?.id });
    }
    return out;
  }
  return { proposer, observer, apresLivraison, rattraper };
}
