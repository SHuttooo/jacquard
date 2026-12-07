// Tests du rangement des données (25/11/2026) : archive AAAA/MM et _prive, file d'attente, copie incrémentale de Brut.
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, utimesSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createArchive } from '../server/archive.mjs';
import { copieIncrementale } from '../server/routines.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };
const T = mkdtempSync(join(tmpdir(), 'jacquard-rangement-'));

// Archive : AAAA/MM/<fil>.jsonl, sans sous-dossier « conversations » ; fils privés dans _prive.
{
  const local = join(T, 'Brut', 'conversations', 'jacquard'), secours = join(T, 'data');
  const a = createArchive({ localDir: local, secoursDir: secours, prive: t => t?.incognito });
  a.record({ thread_id: 'f1', created_at: '2026-11-25T10:00:00Z', role: 'user', content: 'bonjour' }, { title: 'x', project_id: 'jacquard' });
  a.record({ thread_id: 'f2', created_at: '2026-11-25T10:00:00Z', role: 'user', content: 'secret' }, { title: 'y', project_id: 'jacquard', incognito: 1 });
  check('Archive : rangée AAAA/MM/<fil>.jsonl', existsSync(join(local, '2026', '11', 'f1.jsonl')));
  check('Archive : fil incognito dans _prive', existsSync(join(local, '_prive', '2026', '11', 'f2.jsonl')) && !existsSync(join(local, '2026', '11', 'f2.jsonl')));
  check('Archive : pas de dossier conversations/ en trop', !existsSync(join(local, 'conversations')));
  // Dossier injoignable : la ligne attend dans le secours, puis est rattrapée.
  const bloque = join(T, 'fichier-pas-dossier'); writeFileSync(bloque, 'x');
  const b = createArchive({ localDir: bloque, secoursDir: secours });
  b.record({ thread_id: 'f3', created_at: '2026-11-25T10:00:00Z', content: 'attente' }, {});
  check('Archive : écriture impossible → file d\'attente', readFileSync(join(secours, '_a-copier.jsonl'), 'utf8').includes('attente'));
  rmSync(bloque); mkdirSync(bloque);
  b.flushPending();
  check('Archive : file rattrapée au retour', existsSync(join(bloque, '2026', '11', 'f3.jsonl')) && readFileSync(join(secours, '_a-copier.jsonl'), 'utf8') === '');
}

// Copie incrémentale : nouveaux fichiers copiés, inchangés ignorés, fichier raccourci gardé à côté, rien d'effacé.
{
  const src = join(T, 'src'), dst = join(T, 'dst');
  mkdirSync(join(src, 'p'), { recursive: true });
  writeFileSync(join(src, 'p', 'a.jsonl'), 'ligne 1\n');
  let r = copieIncrementale(src, dst, '2026-11-25');
  check('Copie : premier passage copie tout', r.copies === 1 && readFileSync(join(dst, 'p', 'a.jsonl'), 'utf8') === 'ligne 1\n');
  r = copieIncrementale(src, dst, '2026-11-25');
  check('Copie : rien de nouveau, rien copié', r.copies === 0);
  writeFileSync(join(src, 'p', 'a.jsonl'), 'ligne 1\nligne 2\n');
  r = copieIncrementale(src, dst, '2026-11-25');
  check('Copie : fichier qui a grandi recopié', r.copies === 1 && readFileSync(join(dst, 'p', 'a.jsonl'), 'utf8').includes('ligne 2'));
  writeFileSync(join(src, 'p', 'a.jsonl'), 'court\n'); const t = new Date(Date.now() + 5000); utimesSync(join(src, 'p', 'a.jsonl'), t, t);
  r = copieIncrementale(src, dst, '2026-11-26');
  check('Copie : fichier raccourci → ancienne copie gardée à côté', readFileSync(join(dst, 'p', 'a.jsonl.2026-11-26'), 'utf8').includes('ligne 2') && readFileSync(join(dst, 'p', 'a.jsonl'), 'utf8') === 'court\n');
  rmSync(join(src, 'p', 'a.jsonl'));
  copieIncrementale(src, dst, '2026-11-27');
  check('Copie : fichier disparu de la source gardé dans Brut', existsSync(join(dst, 'p', 'a.jsonl')) && readdirSync(join(dst, 'p')).length === 2);
}

try { rmSync(T, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
