// Bilan « ce que tu as fait et ce qui m'attend » (simulation du 01/12/2026, demande 8) : voir_attente ne rendait que les
// éléments Qn ; le bilan a oublié le rappel programmé, le fil mis de côté et une fonction écrite mais pas testée.
// complementsBilan ajoute, en lecture seule : les rappels à venir, les fils de côté et les travaux « pas fini / non
// vérifié » (dernier bilan d'un fil actif dans les 48 h).

export const PAS_FINI = /Statut\s*:\s*PAS\s+FINI|\bnon\s+vérifié(e|s|es)?\b|\bne\s+sont\s+(donc\s+)?pas\s+vérifié|\bn'est\s+(donc\s+)?pas\s+vérifié|\bpas\s+pu\s+(les\s+|le\s+|la\s+)?(lancer|exécuter|tester|vérifier)/i;
export const FINI = /Statut\s*:\s*(FINI|TERMIN)/i;

const lien = (p, t) => (p && t ? `#/p/${p}/t/${t}` : null);
const court = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const metaDe = m => { try { return typeof m.meta === 'string' ? JSON.parse(m.meta || '{}') || {} : m.meta || {}; } catch { return {}; } };

/** messages : derniers messages de l'agent d'un fil, du plus récent au plus ancien. */
export function etatTravail(messages = []) {
  for (const m of messages) {
    const meta = metaDe(m), c = String(m.content || '');
    if (meta.fin?.statut === 'pas_fini' || (PAS_FINI.test(c) && meta.fin?.tests !== 'vert')) {
      const ligne = c.split('\n').find(l => PAS_FINI.test(l)) || c;
      return { pas_fini: true, extrait: court(ligne, 220), le: m.created_at || null };
    }
    if (FINI.test(c) || meta.fin?.tests === 'vert') return { pas_fini: false };
  }
  return { pas_fini: false };
}

export function complementsBilan({ raw, memeCompte = () => true, nomProjet = id => id, now = Date.now(), heures = 48, limite = 10 } = {}) {
  const maintenant = new Date(now).toISOString();
  const out = { rappels: [], de_cote: [], pas_fini: [] };
  let colDeCote = false;
  try { colDeCote = raw.prepare(`PRAGMA table_info(threads)`).all().some(c => c.name === 'de_cote_jusqua'); } catch {}
  try {
    for (const r of raw.prepare(`SELECT r.id, r.quand, r.texte, r.agir, r.thread_id, t.title, t.project_id FROM rappels r LEFT JOIN threads t ON t.id = r.thread_id WHERE r.fait = 0 ORDER BY r.quand LIMIT 200`).all()) {
      if (!memeCompte(r.project_id)) continue;
      out.rappels.push({ id: r.id, quand: r.quand, texte: court(r.texte, 240), action: !!r.agir, fil: r.title || null, projet: r.project_id ? nomProjet(r.project_id) : null, lien: lien(r.project_id, r.thread_id) });
      if (out.rappels.length >= limite) break;
    }
  } catch {}
  if (colDeCote) {
    try {
      for (const t of raw.prepare(`SELECT id, title, project_id, de_cote_jusqua FROM threads WHERE de_cote_jusqua IS NOT NULL AND de_cote_jusqua > ? AND COALESCE(archive, 0) = 0 ORDER BY de_cote_jusqua LIMIT 100`).all(maintenant)) {
        if (!memeCompte(t.project_id)) continue;
        out.de_cote.push({ fil: t.title, projet: nomProjet(t.project_id), jusqua: t.de_cote_jusqua, lien: lien(t.project_id, t.id) });
        if (out.de_cote.length >= limite) break;
      }
    } catch {}
  }
  try {
    const depuis = new Date(now - heures * 3600e3).toISOString();
    const fils = raw.prepare(`SELECT id, title, project_id, kind FROM threads WHERE updated_at > ? AND COALESCE(archive, 0) = 0 AND COALESCE(kind, 'fil') != 'coordinateur' ORDER BY updated_at DESC LIMIT 200`).all(depuis);
    const derniers = raw.prepare(`SELECT content, meta, created_at FROM messages WHERE thread_id = ? AND role = 'assistant' ORDER BY id DESC LIMIT 3`);
    for (const t of fils) {
      if (!memeCompte(t.project_id)) continue;
      const e = etatTravail(derniers.all(t.id));
      if (!e.pas_fini) continue;
      out.pas_fini.push({ fil: t.title, projet: nomProjet(t.project_id), ce_qui_reste: e.extrait, le: e.le, lien: lien(t.project_id, t.id) });
      if (out.pas_fini.length >= limite) break;
    }
  } catch {}
  out.bilan = 'Pour « qu’est-ce qui m’attend ? » : cite aussi les rappels à venir, les fils mis de côté et les travaux pas finis ou non vérifiés (avec le lien du fil), pas seulement les Qn.';
  return out;
}
