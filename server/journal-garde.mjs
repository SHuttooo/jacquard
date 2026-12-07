// Journal du garde, lisible dans l'interface (Réglages › Journal du garde) : refus du garde (garde-refus.jsonl), demandes
// d'accord (garde-demandes.jsonl) et décisions (garde-decisions.jsonl : accordé, refusé par l’utilisateur, expiré, corbeille…).
// Les deux premiers sont écrits par le garde ; le troisième par le serveur. Ajout seul ; ce module ne fait que lire et ajouter.
import { appendFileSync, existsSync, openSync, readSync, fstatSync, closeSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

export function createJournalGarde({ dataDir }) {
  const F = { refus: join(dataDir, 'garde-refus.jsonl'), demandes: join(dataDir, 'garde-demandes.jsonl'), decisions: join(dataDir, 'garde-decisions.jsonl') };
  // Ce qui est montré d'une action : la commande, le fichier ou l'adresse, jamais le contenu écrit.
  const cibleDe = (input = {}) => String(input.command ?? input.commande ?? input.file_path ?? input.notebook_path ?? input.chemin ?? input.path ?? input.url ?? input.pattern ?? '').slice(0, 300);

  function noter(e) {
    try {
      mkdirSync(dirname(F.decisions), { recursive: true });
      appendFileSync(F.decisions, JSON.stringify({ at: new Date().toISOString(), fil: e.fil || null, projet: e.projet || null, outil: e.outil || '?', cible: String(e.cible || '').slice(0, 300), decision: e.decision, regle: String(e.regle || '').slice(0, 400), ...(e.detail ? { detail: e.detail } : {}) }) + '\n');
    } catch {}
  }

  // Dernières lignes d'un fichier (au plus ~2 Mo lus depuis la fin).
  function dernieres(f, max) {
    if (!existsSync(f)) return [];
    const fd = openSync(f, 'r');
    try {
      const taille = fstatSync(fd).size, n = Math.min(taille, 2 * 1024 * 1024);
      const buf = Buffer.alloc(n); readSync(fd, buf, 0, n, taille - n);
      const l = buf.toString('utf8').split('\n').filter(Boolean);
      if (n < taille) l.shift(); // première ligne peut-être coupée
      return l.slice(-max).map(x => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
    } finally { closeSync(fd); }
  }

  function lire({ limit = 200, visible = () => true } = {}) {
    const lim = Math.max(1, Math.min(Number(limit) || 200, 2000));
    const tout = [
      ...dernieres(F.refus, lim * 2).map(j => ({ at: j.at, fil: j.fil || null, projet: j.projet || null, outil: j.tool || '?', cible: cibleDe(j.input), decision: 'refusé', regle: String(j.reason || '').slice(0, 400), source: 'garde' })),
      ...dernieres(F.demandes, lim * 2).map(j => ({ at: j.at, fil: j.fil || null, projet: j.projet || null, outil: j.tool || '?', cible: String(j.cible || '').slice(0, 300), decision: 'demandé', regle: [...(j.raisons || []), ...(j.suppression ? ['SUPPRESSION'] : [])].join(' ; ').slice(0, 400), source: 'garde' })),
      ...dernieres(F.decisions, lim * 2).map(j => ({ ...j, source: 'serveur' })),
    ].filter(e => e.at && visible(e));
    tout.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    return tout.slice(0, lim);
  }
  return { noter, lire, cibleDe, fichiers: F };
}
