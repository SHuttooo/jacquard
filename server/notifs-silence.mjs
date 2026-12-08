// Interrupteur global des notifications (06/12) : « Notifications : marche / silencieux », le même sur le téléphone et le PC.
// Silencieux = aucun push, aucun son, aucune pastille qui clignote ; les notifications s'accumulent sans bruit dans la cloche.
// Durées : 1 h, jusqu'à demain 8 h (heure de Paris), ou jusqu'à ce que l’utilisateur rallume. Fonctions pures + petite table.
export const MODES_SILENCE = {
  '1h': 'pendant 1 h',
  demain8h: 'jusqu’à demain 8 h',
  toujours: 'jusqu’à ce que je rallume',
};

// Heure et minute à Paris (le NAS tourne en UTC dans Docker).
export function heureParis(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  return Number(p.hour) * 60 + Number(p.minute);
}

/** Fin du silence pour un mode : date ISO, 'toujours', ou null (mode inconnu). « demain 8 h » = le prochain 8 h à Paris. */
export function finSilence(mode, maintenant = new Date()) {
  if (mode === '1h') return new Date(maintenant.getTime() + 3600e3).toISOString();
  if (mode === 'toujours') return 'toujours';
  if (mode === 'demain8h') {
    const m = heureParis(maintenant);
    const reste = ((8 * 60 - m) + 1440) % 1440 || 1440; // minutes jusqu'au prochain 8 h 00
    const fin = new Date(maintenant.getTime() + reste * 60e3);
    fin.setUTCSeconds(0, 0);
    return fin.toISOString();
  }
  return null;
}

/** true si l'heure (Paris) est dans la plage calme ; la plage peut passer minuit (23:00 → 08:00). */
export function dansHeuresCalmes(maintenant, { actif = true, debut = '23:00', fin = '08:00' } = {}) {
  if (!actif) return false;
  const min = s => { const [h, m] = String(s || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (Number.isFinite(m) ? m : 0) : null; };
  const a = min(debut), b = min(fin), t = heureParis(maintenant);
  if (a == null || b == null || a === b) return false;
  return a < b ? t >= a && t < b : t >= a || t < b;
}

// Table de l'état (base principale de Jacquard : vaut pour tous les appareils de la personne).
export function creerSilence(raw, { maintenant = () => new Date() } = {}) {
  raw.exec('CREATE TABLE IF NOT EXISTS push_silence (user_id TEXT PRIMARY KEY, mode TEXT NOT NULL, jusqu TEXT NOT NULL, depuis TEXT NOT NULL)');
  const lire = userId => {
    const r = raw.prepare('SELECT mode, jusqu, depuis FROM push_silence WHERE user_id = ?').get(String(userId));
    if (!r) return { actif: false, mode: null, jusqu: null, depuis: null };
    if (r.jusqu !== 'toujours' && Date.parse(r.jusqu) <= maintenant().getTime()) { // échu : rallumé tout seul
      raw.prepare('DELETE FROM push_silence WHERE user_id = ?').run(String(userId));
      return { actif: false, mode: null, jusqu: null, depuis: null };
    }
    return { actif: true, ...r };
  };
  return {
    lire,
    actif: userId => lire(userId).actif,
    // mode : '1h' | 'demain8h' | 'toujours' ; null ou 'off' : rallumer.
    regler(userId, mode) {
      if (mode == null || mode === 'off' || mode === false) { raw.prepare('DELETE FROM push_silence WHERE user_id = ?').run(String(userId)); return lire(userId); }
      const jusqu = finSilence(mode, maintenant());
      if (!jusqu) throw new Error('silence : 1h, demain8h ou toujours');
      raw.prepare('INSERT OR REPLACE INTO push_silence (user_id, mode, jusqu, depuis) VALUES (?, ?, ?, ?)').run(String(userId), mode, jusqu, maintenant().toISOString());
      return lire(userId);
    },
  };
}
