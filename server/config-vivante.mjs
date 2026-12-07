// Réglages YAML relus à chaud (revue d'architecture du 30/11).
// Avant : config/regles.yaml était relu et analysé à CHAQUE appel de getRegles (des dizaines de fois par tour), et une
// modification qui cassait le YAML faisait échouer chaque tour, relais et routine jusqu'à la correction.
// Maintenant : (1) gardé en mémoire tant que le fichier ne change pas (date + taille) ; (2) si le YAML casse, la dernière
// version lisible reste en service et l'erreur est journalisée une fois (« last known good » ; gemini-cli valide ses
// réglages au chargement, settings-validation.ts ; hermes migre et signale, hermes_cli/config.py). Copie rendue à chaque
// appel : un appelant qui modifie l'objet ne touche pas le cache. Premier chargement cassé : l'erreur remonte (comme avant).
// Le garde (server/garde.mjs, processus à part) lit toujours le fichier lui-même : rien ne change pour lui.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export function createYamlVivant(dir, { parse, log = m => console.error(m) }) {
  const dernierBon = new Map();
  return function yamlVivant(f) {
    const p = join(dir, f);
    const d = dernierBon.get(f);
    let st; try { st = statSync(p); } catch (e) { if (d) return structuredClone(d.v); throw e; }
    const cle = `${st.mtimeMs}:${st.size}`;
    if (d && d.cle === cle) return structuredClone(d.v);
    try { const v = parse(readFileSync(p, 'utf8')); dernierBon.set(f, { cle, v }); return structuredClone(v); }
    catch (e) {
      if (!d) throw e;
      if (d.erreur !== cle) { d.erreur = cle; log(`config/${f} illisible (${e.message}) : la dernière version lisible reste en service`); }
      return structuredClone(d.v);
    }
  };
}
