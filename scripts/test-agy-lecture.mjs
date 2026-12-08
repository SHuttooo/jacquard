// Point 17 Astrolab (07/12) : le Pilote sous Gemini (Antigravity) relisait son contexte.md par tranches de 30 lignes
// (36 lectures dans un tour). Un test par sous-point :
//  1) gros contexte : début et fin dans le message même, plus de lecture obligatoire par tranches ;
//  2) « read file » : la consigne nomme lire_fichier, pas read_file (refusé par la règle d'agy read_file(*)) ;
//  3) lire_fichier accepte « limite » (et limit, offset…) ;
//  4) frein : 3e lecture du même passage refusée, et un fichier ne se relit pas sans fin ;
//  5) après un résumé, le résumé et la mémoire du fil ne sont plus répétés dans le dossier de bascule (le même résumé
//     3 fois, ≈ 40 Ko, dans le contexte réel de 175 Ko : il passe sous le seuil du message direct).
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preparerAppelAgy, teteEtQueue, AGY_MAX_DIRECT } from '../server/providers/agy-cli.mjs';
import { normaliserAlias } from '../server/mcp-socle.mjs';
import { creerFreinLecture, pagesPour } from '../server/lecture-frein.mjs';
import { openDb } from '../server/db.mjs';
import { createFilContexte } from '../server/fil-contexte.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };
const dir = mkdtempSync(join(tmpdir(), 'agy-lecture-'));
try {
  // 1) Contexte réel du 07/12 : 174 764 octets, 1 458 lignes.
  const lignes = ['<instructions>', 'DEBUT-INSTRUCTIONS Tu es Jacquard.'];
  for (let i = 0; lignes.join('\n').length < 172000; i++) lignes.push(`[jacquard] échange ancien ${i} : ` + 'détail du travail et des fichiers. '.repeat(3));
  lignes.push('<nouveau_message>', 'FIN-NOUVEAU-MESSAGE avance sur le lot 74', '</nouveau_message>');
  const texte = lignes.join('\n');
  const appel = preparerAppelAgy(texte, { outilsJacquard: true, dossierTmp: dir });
  const msg = JSON.parse(appel.stdin).message.content;
  vrai(readFileSync(join(appel.dossier, 'contexte.md'), 'utf8') === texte, '1) fichier de contexte complet gardé (détail à la demande)');
  vrai(msg.includes('DEBUT-INSTRUCTIONS') && msg.includes('FIN-NOUVEAU-MESSAGE'), '1) instructions et nouveau message DANS le message : rien à lire avant de répondre');
  vrai(Buffer.byteLength(msg, 'utf8') <= AGY_MAX_DIRECT, '1) message sous le seuil direct d’agy', Buffer.byteLength(msg, 'utf8'));
  vrai(!/EN ENTIER/.test(msg) && /Ne le lis PAS en entier/.test(msg), '1) plus de consigne « lis-le EN ENTIER »');
  const q = teteEtQueue(texte, AGY_MAX_DIRECT);
  const tl = texte.split('\n');
  vrai(q.tete === tl.slice(0, q.de - 1).join('\n') && q.queue === tl.slice(q.a).join('\n'), '1) lignes omises annoncées exactement (de..a, numérotées comme le fichier)', `${q.de}..${q.a}`);
  vrai(teteEtQueue('court', AGY_MAX_DIRECT).queue === '' && preparerAppelAgy('court', {}).dossier === null, '1) petit contexte : inchangé, direct, sans fichier');
  // 2)
  vrai(/lire_fichier du serveur jacquard-fichiers \(pas read_file\)/.test(msg), '2) consigne : lire_fichier, pas read_file (refusé par agy)');
  // 3)
  const a3 = normaliserAlias('lire_fichier', { chemin: 'x.md', debut: 652, limite: 30 });
  vrai(a3.lignes === 30 && !('limite' in a3) && a3.debut === 652, '3) « limite » accepté comme « lignes »', JSON.stringify(a3));
  const a3b = normaliserAlias('lire_fichier', { path: 'x.md', offset: 10, limit: 400 });
  vrai(a3b.chemin === 'x.md' && a3b.debut === 10 && a3b.lignes === 400, '3) path / offset / limit acceptés aussi', JSON.stringify(a3b));
  vrai(normaliserAlias('lire_fichier', { chemin: 'x', lignes: 5, limite: 9 }).lignes === 5, '3) « lignes » donné explicitement l’emporte');
  // 4)
  const f = creerFreinLecture();
  vrai(!f.noter('/c.md', { debut: 652, lignes: 30, pages: 27 }).stop && !f.noter('/c.md', { debut: 652, lignes: 30, pages: 27 }).stop, '4) un même passage : 2 lectures permises');
  const r4 = f.noter('/c.md', { debut: 652, lignes: 30, pages: 27 });
  vrai(r4.stop && /chercher/.test(r4.motif), '4) 3e lecture du même passage : refusée, avec quoi faire à la place', r4.motif);
  const g = creerFreinLecture(); let stop = null, n = 0;
  for (let i = 0; i < 36 && !stop; i++) { const r = g.noter('/p.md', { debut: 1 + i * 30, lignes: 30, pages: 2 }); n++; if (r.stop) stop = r; }
  vrai(stop && n === 5, '4) petit fichier (2 pages) relu par tranches : arrêt à la 5e lecture (2 pages + 2 relectures)', n);
  const h = creerFreinLecture(); let ok36 = 0; for (let i = 0; i < 36; i++) if (!h.noter('/g.md', { debut: 1 + i * 30, lignes: 30, pages: 1 }).stop) ok36++;
  vrai(ok36 === 3, '4) la boucle du 07/12 (36 lectures) : 3 servies au plus pour un fichier d’une page', ok36);
  vrai(pagesPour(174764, 6600) === 27 && pagesPour(0, 6600) === 1, '4) pages d’un fichier : 175 Ko à 6,6 Ko = 27');
  // 5)
  const db = openDb(join(dir, 'u.db'));
  const fc = createFilContexte({ db, getRegles: () => ({ moteur: {} }), resolveChain: () => [], contexte: { projectDir: () => join(dir, 'proj') }, emit: () => {}, logActivity: () => {} });
  const th = db.createThread({ project_id: 'jacquard', title: 'pilote' });
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push(db.addMessage({ thread_id: th.id, role: i % 2 ? 'assistant' : 'user', author: i % 2 ? 'claude' : 'proprio', content: `MSG-${i} demande de l’utilisateur ${i}` }).id);
  db.raw.prepare(`INSERT INTO compactions(thread_id, de_message, a_message, resume, consigne, declencheur, tokens_avant, modele, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(th.id, ids[0], ids[3], 'RESUME-UNIQUE ' + 'décisions et état. '.repeat(50), null, 'avant', 1000, null, new Date().toISOString());
  const t = db.getThread(th.id);
  const avec = fc.dossierBascule(t, { de: { provider: 'claude', model: 'opus' }, vers: { provider: 'antigravity', model: 'gemini' } });
  const sans = fc.dossierBascule(t, { de: { provider: 'claude', model: 'opus' }, vers: { provider: 'antigravity', model: 'gemini' }, resumes: false });
  vrai(avec.includes('RESUME-UNIQUE'), '5) sans résumé dans la vue (reprise de session) : le dossier garde les résumés, comme avant');
  vrai(!sans.includes('RESUME-UNIQUE') && !sans.includes('MSG-0 demande'), '5) vue avec résumé : ni résumé ni mémoire répétés dans le dossier', sans.slice(0, 300));
  vrai(sans.includes('Reprise du fil par un autre modèle') && sans.length < avec.length, '5) le dossier garde l’en-tête de bascule, plus court');
  const vue = fc.vue(th.id);
  vrai(vue.filter(x => x.type === 'resume').length === 1, '5) la vue porte le résumé une seule fois');
  const src = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8');
  vrai(/resumes: !items\.some\(i => i\.type === 'resume'\)/.test(src), '5) runner : session neuve dont la vue a un résumé → dossier sans résumé');
  try { db.raw.close?.(); } catch {}
} finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
