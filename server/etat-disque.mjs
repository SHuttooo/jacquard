// Petit état gardé sur disque (revue d'architecture du 30/11, P8/P9) : ce qui vivait seulement en mémoire et se perdait à
// chaque redémarrage (relais des fils en attente de regroupement, santé des fournisseurs). Un fichier JSON par état dans
// data/, écrit de façon atomique (fichier temporaire puis renommage) ; un fichier absent ou abîmé vaut un état vide.
import { readFileSync, writeFileSync, renameSync, mkdirSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';

/** fichier = chemin complet, ou null (aucune écriture : tests unitaires, état purement en mémoire). */
export function createEtatDisque(fichier) {
  if (fichier) { try { mkdirSync(dirname(fichier), { recursive: true }); } catch {} }
  return {
    fichier,
    lire() {
      if (!fichier) return {};
      try { const o = JSON.parse(readFileSync(fichier, 'utf8')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
    },
    ecrire(o) {
      if (!fichier) return;
      try {
        if (!o || !Object.keys(o).length) { try { unlinkSync(fichier); } catch {} return; }
        const t = `${fichier}.${process.pid}.tmp`;
        writeFileSync(t, JSON.stringify(o));
        renameSync(t, fichier);
      } catch (e) { console.error('état sur disque', fichier, e.message); }
    },
  };
}

export const fichierEtat = (dir, nom) => (dir ? join(dir, nom) : null);
