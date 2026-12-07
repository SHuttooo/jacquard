// Archive « tout, tout, tout » : chaque message en JSON, une ligne par message, par fil et par mois.
// Rangement : <archive_locale>/AAAA/MM/<fil>.jsonl (sur le NAS : Brut/conversations/jacquard/AAAA/MM/…).
// archive_nas (facultatif, vide sur le NAS) : seconde copie. Si une écriture échoue (partage réseau injoignable),
// la ligne attend dans <secours>/_a-copier.jsonl et est rattrapée au message suivant ou au démarrage.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';

// prive(thread) : fils incognito et projets sensibles, rangés à part (<archive>/_prive/…) pour qu'aucun agent ne les lise.
export function createArchive({ localDir, nasDir = null, secoursDir = null, prive = () => false }) {
  const pendingFile = join(secoursDir || localDir, '_a-copier.jsonl');
  const ancienPending = join(localDir, '_a-copier-sur-nas.jsonl'); // ancien nom (avant le 25/11/2026)
  const cibles = { local: localDir, nas: nasDir };

  function relPath(msg, thread) {
    const d = new Date(msg.created_at);
    const y = String(d.getFullYear());
    const m = String(d.getMonth() + 1).padStart(2, '0');
    let p = false; try { p = !!prive(thread); } catch {}
    return join(...(p ? ['_prive'] : []), y, m, `${msg.thread_id}.jsonl`);
  }

  function writeLine(root, rel, line) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    appendFileSync(p, line + '\n', 'utf8');
  }

  function enAttente(cible, rel, line) {
    mkdirSync(dirname(pendingFile), { recursive: true });
    appendFileSync(pendingFile, JSON.stringify({ cible, rel, line }) + '\n', 'utf8');
  }

  function flushPending() {
    for (const f of [pendingFile, ancienPending]) {
      if (!existsSync(f)) continue;
      const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean);
      if (!lines.length) continue;
      const left = [];
      for (const l of lines) {
        try {
          const { cible = 'nas', rel, line } = JSON.parse(l);
          const root = cibles[cible];
          if (!root) continue; // copie NAS désactivée : rien à rattraper
          writeLine(root, rel.replace(/^conversations[\\/]/, ''), line);
        } catch {
          left.push(l);
        }
      }
      writeFileSync(f, left.length ? left.join('\n') + '\n' : '', 'utf8');
    }
  }

  return {
    record(msg, thread) {
      const rel = relPath(msg, thread);
      const line = JSON.stringify({ ...msg, fil: thread?.title, projet: thread?.project_id });
      try { flushPending(); } catch {}
      try { writeLine(localDir, rel, line); } catch { try { enAttente('local', rel, line); } catch {} }
      if (!nasDir) return;
      try { writeLine(nasDir, rel, line); } catch { try { enAttente('nas', rel, line); } catch {} }
    },
    flushPending() { try { flushPending(); } catch {} },
  };
}
