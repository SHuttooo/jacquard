// Verrou de l'index (Brut/conversations/_index/.verrou) : le PC (par le partage réseau) et le NAS peuvent écrire dans
// l'index ; un seul à la fois. Création exclusive ; un verrou de plus de 15 min est considéré abandonné.
import { openSync, closeSync, writeSync, unlinkSync, statSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';

const attendre = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function verrouIndex(dossierIndex, { delaiMs = 120e3, perimeMs = 15 * 60e3 } = {}) {
  mkdirSync(dossierIndex, { recursive: true });
  const f = join(dossierIndex, '.verrou');
  const fin = Date.now() + delaiMs;
  for (;;) {
    try {
      const fd = openSync(f, 'wx');
      writeSync(fd, JSON.stringify({ hote: hostname(), pid: process.pid, depuis: new Date().toISOString() }));
      closeSync(fd);
      let libere = false;
      return { liberer: () => { if (libere) return; libere = true; try { unlinkSync(f); } catch {} } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - statSync(f).mtimeMs > perimeMs) { unlinkSync(f); continue; } } catch { continue; }
      if (Date.now() > fin) throw new Error(`index occupé par un autre import (${f})`);
      attendre(1000);
    }
  }
}
