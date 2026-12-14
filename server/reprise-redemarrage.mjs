// Reprise des conversations coupées par un redémarrage : compteur DURABLE par fil (revue d'architecture du 30/11).
// Avant : chaque démarrage relançait les fils dont le dernier message est une demande de moins de 2 h. La relance ajoute
// elle-même une demande (« (Jacquard a redémarré pendant ton travail… ») qui rafraîchit la fenêtre de 2 h : un fil tué à
// chaque redémarrage (déploiements en série, ou message qui fait planter le serveur) était relancé sans fin.
// Repris d'OpenCode (packages/core/src/session/execution/restart.ts : au plus 10 reprises par tour, compteur durable,
// puis tour clos en « aborted ») : ici 2 reprises par demande, puis on s'arrête et on le dit dans le fil.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export const TEXTE_REPRISE = '(Jacquard a redémarré pendant ton travail : reprends là où tu en étais, la demande est juste au-dessus.)';
export const RE_REPRISE = /^\((?:Jacquard|Jacquard) a redémarré pendant ton travail/;

// Compatibilité avec les demandes reçues sans ligne dans le journal des tours.
export function demandesSansTour(raw, depuis) {
  return raw.prepare(`SELECT t.id, m.meta FROM threads t
    JOIN messages m ON m.id = (SELECT MAX(id) FROM messages WHERE thread_id = t.id AND masque IS NULL)
    WHERE m.role = 'user' AND m.created_at >= ? AND t.kind != 'tache' AND t.archive = 0
      AND NOT EXISTS (SELECT 1 FROM tours j WHERE j.thread_id = t.id AND j.message_id = m.id)
      AND NOT (CASE WHEN json_valid(m.meta) THEN
        COALESCE(json_extract(m.meta, '$.lu_en_route'), 0)
        OR COALESCE(json_extract(m.meta, '$.en_cours_de_tour'), 0)
        OR COALESCE(json_extract(m.meta, '$.avec_reprise'), 0)
        ELSE 0 END)
    ORDER BY m.id DESC LIMIT 5`).all(depuis);
}

export function createReprisesRedemarrage({ dir, max = 2, garderMs = 24 * 3600e3, horloge = () => Date.now() }) {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'reprises-redemarrage.json');
  const lire = () => {
    try {
      const o = JSON.parse(readFileSync(f, 'utf8'));
      if (!o || Array.isArray(o) || typeof o !== 'object') return null;
      for (const v of Object.values(o)) {
        if (!Number.isSafeInteger(v?.n) || v.n < 1 || typeof v.le !== 'string' || !Number.isFinite(Date.parse(v.le))) return null;
      }
      return o;
    } catch (e) { return e.code === 'ENOENT' ? {} : null; }
  };
  let alerte = false;
  function refuser() {
    const premierRefus = !alerte;
    alerte = true;
    return {ok:false, premierRefus, erreur:'Compteur de reprises indisponible. Aucun nouvel essai automatique.'};
  }
  const ecrire = o => { const t = `${f}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(o), {flush:true}); renameSync(t, f); };
  return {
    fichier: f,
    /**
     * ancre = id du dernier message du fil qui n'est pas une relance automatique (la vraie demande).
     * Rend { ok, n, premierRefus } : ok = on peut relancer (tentative comptée), n = tentatives déjà faites pour cette ancre,
     * premierRefus = premier refus après le plafond (le dire une seule fois dans le fil).
     */
    autoriser(threadId, ancre) {
      const o = lire(), maintenant = horloge();
      if (!o) return refuser();
      for (const [k, v] of Object.entries(o)) if (!v?.le || maintenant - Date.parse(v.le) > garderMs) delete o[k];
      const cle = `${threadId}:${ancre}`;
      const n = Number(o[cle]?.n || 0);
      // Au-delà du plafond, on compte encore : premierRefus sert à ne prévenir l’utilisateur qu'une fois.
      o[cle] = { n: n + 1, le: n >= max ? o[cle].le : new Date(maintenant).toISOString() };
      try { ecrire(o); } catch { return refuser(); }
      alerte = false;
      return n >= max ? { ok: false, n, premierRefus: n === max } : { ok: true, n };
    },
  };
}
