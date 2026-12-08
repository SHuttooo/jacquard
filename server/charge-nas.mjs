// Charge du NAS (07/12, 13 h 22 : charge 12 à 15 avec plusieurs chantiers en parallèle, risque de gel). Avant de démarrer
// un chantier (lot du Pilote Évolution, fil lancé par un coordinateur), on regarde :
//   - le verrou des charges lourdes (scripts/lourd.sh qui) : tenu → on attend ;
//   - la charge moyenne sur 1 minute (os.loadavg) : au-dessus du seuil → on attend.
// Rien n'échoue : l'appelant met le chantier en attente avec la raison et réessaie plus tard. Lecture seule.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join } from 'node:path';

/** Seuil par défaut : le nombre de cœurs (une charge au-delà = des processus qui attendent le processeur), au moins 2. */
export const seuilParDefaut = () => Math.max(2, (cpus() || []).length || 2);

/** Décision pure : { libre, raison } d'après le détenteur du verrou (null = libre), la charge et le seuil. */
export function decisionCharge({ lourd = null, charge = 0, seuil = seuilParDefaut() } = {}) {
  if (lourd) return { libre: false, raison: `une charge lourde tourne (${String(lourd).trim().slice(0, 120)})` };
  if (Number.isFinite(charge) && Number.isFinite(seuil) && seuil > 0 && charge > seuil) return { libre: false, raison: `NAS chargé (charge ${charge.toFixed(1)} > seuil ${seuil})` };
  return { libre: true, raison: '' };
}

/**
 * Lecteur avec cache (cacheMs) : etat() → { libre, raison, charge, seuil }. seuil() lu à chaque appel (réglable).
 * qui() : détenteur du verrou ou null ; par défaut « sh scripts/lourd.sh qui » (absent ou en erreur → considéré libre :
 * le verrou lui-même reste la vraie barrière des charges lourdes).
 */
export function createChargeNas({ root, seuil = () => seuilParDefaut(), lireCharge = () => loadavg()[0], qui = null, cacheMs = 15000, maintenant = () => Date.now() } = {}) {
  const sh = root ? join(root, 'scripts', 'lourd.sh') : null;
  const quiDefaut = () => {
    if (!sh || !existsSync(sh) || process.platform === 'win32') return null;
    try { const t = execFileSync('sh', [sh, 'qui'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim(); return /^libre\b/.test(t) || !t ? null : t; } catch { return null; }
  };
  const lireQui = qui || quiDefaut;
  let cache = null;
  function etat({ frais = false } = {}) {
    const t = maintenant();
    if (!frais && cache && t - cache.t < cacheMs) return cache.v;
    let s = seuilParDefaut(); try { const v = Number(seuil()); if (Number.isFinite(v) && v > 0) s = v; } catch {}
    let c = 0; try { c = Number(lireCharge()) || 0; } catch {}
    let l = null; try { l = lireQui(); } catch {}
    const v = { ...decisionCharge({ lourd: l, charge: c, seuil: s }), charge: c, seuil: s };
    cache = { t, v };
    return v;
  }
  return { etat };
}
