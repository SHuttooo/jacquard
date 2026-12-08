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

export function createReprisesRedemarrage({ dir, max = 2, garderMs = 24 * 3600e3, horloge = () => Date.now() }) {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'reprises-redemarrage.json');
  const lire = () => { try { const o = JSON.parse(readFileSync(f, 'utf8')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
  const ecrire = o => { const t = `${f}.${process.pid}.tmp`; writeFileSync(t, JSON.stringify(o)); renameSync(t, f); };
  return {
    fichier: f,
    /**
     * ancre = id du dernier message du fil qui n'est pas une relance automatique (la vraie demande).
     * Rend { ok, n, premierRefus } : ok = on peut relancer (tentative comptée), n = tentatives déjà faites pour cette ancre,
     * premierRefus = premier refus après le plafond (le dire une seule fois dans le fil).
     */
    autoriser(threadId, ancre) {
      const o = lire(), maintenant = horloge();
      for (const [k, v] of Object.entries(o)) if (!v?.le || maintenant - Date.parse(v.le) > garderMs) delete o[k];
      const cle = `${threadId}:${ancre}`;
      const n = Number(o[cle]?.n || 0);
      // Au-delà du plafond, on compte encore : premierRefus sert à ne prévenir l’utilisateur qu'une fois.
      o[cle] = { n: n + 1, le: n >= max ? o[cle].le : new Date(maintenant).toISOString() };
      ecrire(o);
      return n >= max ? { ok: false, n, premierRefus: n === max } : { ok: true, n };
    },
  };
}
