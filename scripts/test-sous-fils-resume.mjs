// Nouvelles des sous-fils pour le fil parent (01/12/2026) : seuls les sous-fils qui ont bougé depuis le dernier tour du
// parent, avec leur état, la rubrique « État » de leur carnet et le début de leur dernière réponse ; borné.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { blocSousFils, etatDuCarnet, MAX_SOUS_FILS } from '../server/sous-fils-resume.mjs';
import { cheminCarnet } from '../server/carnet.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 500)}` : ''); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-sous-fils-'));
try {
  const db = openDb(join(dir, 'j.db'));
  const projectDir = id => join(dir, 'projets', id);
  const parent = db.createThread({ project_id: 'jacquard', title: 'Préparer l’oral' });
  const vieux = db.createThread({ project_id: 'jacquard', title: 'Relecture anglais' });
  const neuf = db.createThread({ project_id: 'jacquard', title: 'Diapos (designer)' });
  for (const t of [vieux, neuf]) db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, t.id);
  const at = s => new Date(Date.now() + s * 1000).toISOString();
  const ajoute = (th, role, content, s) => db.raw.prepare(`INSERT INTO messages(uid, thread_id, role, author, content, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(`${th}-${s}`, th, role, role === 'user' ? 'jacquard' : 'claude', content, at(s));
  ajoute(vieux.id, 'assistant', 'Relecture faite.', -100);
  ajoute(parent.id, 'assistant', 'J’ai lancé les deux fils.', -50);
  ajoute(neuf.id, 'assistant', 'Les 16 diapos sont faites : `oral-v6.pptx`, planche vérifiée, 0 contrôle rouge.\n```\nlong code\n```', -10);
  const f = cheminCarnet({ db, projectDir }, { ...neuf, parent_thread_id: parent.id });
  mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(f, '# But\nDiapos de l’oral\n## État\nv6 livrée, vidéos intégrées ; reste la relecture.\n## Suite\n- rien');
  const depuis = db.raw.prepare(`SELECT MAX(created_at) d FROM messages WHERE thread_id = ? AND role = 'assistant'`).get(parent.id).d;
  const b = blocSousFils({ db, projectDir, running: new Set([neuf.id]) }, parent, { depuis });
  vrai(/Diapos \(designer\)/.test(b) && !/Relecture anglais/.test(b), 'seul le sous-fil qui a bougé depuis le dernier tour du parent apparaît', b);
  vrai(/: travaille/.test(b) && /carnet : v6 livrée, vidéos intégrées/.test(b) && /dernière réponse : Les 16 diapos sont faites/.test(b) && /\[code\]/.test(b), 'état, rubrique « État » du carnet et début de la dernière réponse (code replié)', b);
  vrai(blocSousFils({ db, projectDir }, parent, { depuis: at(1000) }) === '', 'rien de neuf : aucun bloc (le contexte ne grossit pas)');
  vrai(blocSousFils({ db, projectDir }, vieux, {}) === '', 'fil sans sous-fil : aucun bloc');
  for (let i = 0; i < MAX_SOUS_FILS + 3; i++) { const t = db.createThread({ project_id: 'jacquard', title: `Sous-fil ${i}` }); db.raw.prepare(`UPDATE threads SET parent_thread_id = ? WHERE id = ?`).run(parent.id, t.id); ajoute(t.id, 'assistant', 'x '.repeat(500), i); }
  const gros = blocSousFils({ db, projectDir }, parent, { depuis });
  vrai(/autre\(s\) sous-fil\(s\) actif\(s\)/.test(gros) && gros.length < 2400, `borné : ${MAX_SOUS_FILS} sous-fils au plus, ${gros.length} caractères`);
  vrai(etatDuCarnet('# Carnet\nBut : x\nÉtat : y') === 'But : x État : y' && etatDuCarnet('## Etat\nok\n## Suite\nz') === 'ok', 'carnet sans rubrique « État » : son début ; avec : la rubrique seule');
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
