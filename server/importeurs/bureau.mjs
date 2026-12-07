// Application de bureau Claude (onglet Code) : chaque session y a un fichier local_<id>.json (dans
// claude-code-sessions/<compte>/<org>/) qui donne le titre affiché (title, titleSource) et l'id de la session Claude Code
// (cliSessionId, priorCliSessionIds). Seuls ces quelques champs sont lus : le reste du fichier (réglages, connecteurs,
// permissions) n'est ni lu ni copié.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { TITRE_GENERIQUE } from './titres.mjs';

// Dossiers possibles selon l'OS (installation MSIX Windows : %LOCALAPPDATA%\Claude-Data\claude_<id>).
export function dossiersBureau() {
  const h = homedir();
  const l = [];
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || join(h, 'AppData', 'Local');
    const cd = join(local, 'Claude-Data');
    if (existsSync(cd)) for (const n of readdirSync(cd)) l.push(join(cd, n, 'claude-code-sessions'));
    l.push(join(process.env.APPDATA || join(h, 'AppData', 'Roaming'), 'Claude', 'claude-code-sessions'));
  } else if (process.platform === 'darwin') l.push(join(h, 'Library', 'Application Support', 'Claude', 'claude-code-sessions'));
  else l.push(join(process.env.XDG_CONFIG_HOME || join(h, '.config'), 'Claude', 'claude-code-sessions'));
  return l.filter(d => existsSync(d));
}

// Renvoie Map(id de session Claude Code → { titre|null, origine: 'bureau', lance_depuis, archive, maj }).
export function titresBureau(dossiers = dossiersBureau()) {
  const t = new Map();
  const parcourir = d => {
    let l; try { l = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of l) {
      const p = join(d, e.name);
      if (e.isDirectory()) { parcourir(p); continue; }
      if (!/^local_.*\.json$/.test(e.name)) continue;
      let j; try { if (statSync(p).size > 5e6) continue; j = JSON.parse(readFileSync(p, 'utf8')); } catch { continue; }
      const titre = typeof j.title === 'string' && j.title.trim() && !TITRE_GENERIQUE.test(j.title.trim()) ? j.title.trim() : null;
      const info = {
        titre, origine: 'bureau', titre_bureau_source: j.titleSource || null,
        lance_depuis: j.remoteControlSpawn?.projectThreadChild ? 'fil-de-projet' : j.remoteControlSpawn ? 'remote-control' : null,
        archive: !!j.isArchived, maj: j.lastActivityAt || null,
      };
      for (const id of [j.cliSessionId, ...(j.priorCliSessionIds || [])].filter(Boolean)) {
        const avant = t.get(id);
        if (!avant || (!avant.titre && info.titre) || (info.maj || 0) > (avant.maj || 0)) t.set(id, avant?.titre && !info.titre ? { ...info, titre: avant.titre } : info);
      }
    }
  };
  for (const d of dossiers) parcourir(d);
  return t;
}
