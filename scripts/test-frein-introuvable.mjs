// 07/12 (Astrolab) : le Pilote a cherché 3 fois resume.txt et hote_00.png ; son script verifier-lot-2.ps1 écrivait dans
// <dépôt>\Saved\Jacquard\verif-<date>\. (a) même chemin introuvable cherché 2 fois → refus avec le listage du dossier
// existant le plus proche ; (b) une commande rend les fichiers créés ou modifiés pendant son exécution.
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { creerFreinIntrouvable, avecFreinIntrouvable } from '../server/lecture-frein.mjs';
const { fichiersTouches, texteFichiersTouches, parentExistant } = createRequire(import.meta.url)('../server/fichiers-touches.cjs');

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };
const dir = mkdtempSync(join(tmpdir(), 'frein-introuvable-'));
try {
  // (a) frein pur
  const f = creerFreinIntrouvable();
  vrai(f.refus('fichier', '/d/resume.txt') === null, '(a) 1re recherche : pas de refus');
  f.noter('fichier', '/d/resume.txt', 'contenu de /d/Saved : Jacquard/');
  const r2 = f.refus('fichier', '/D/resume.txt/');
  vrai(r2 && /Déjà cherché/.test(r2) && r2.includes('contenu de /d/Saved'), '(a) 2e recherche du même chemin : refusée, avec le listage', r2);
  vrai(f.refus('fichier', '/d/autre.txt') === null, '(a) un autre chemin reste cherchable');

  // (a) outil distant (pc_lire) : 2e appel refusé sans rappeler le PC
  let appels = 0;
  const pcLire = avecFreinIntrouvable('pc_lire', async a => { appels++; return { erreur: `fichier introuvable sur le PC. Dossier existant le plus proche : C:\\Astrolab\\Saved\\Jacquard — contenu (récents d'abord) : verif-2026-12-07-2150/` }; });
  await pcLire({ chemin: 'C:\\Astrolab\\Saved\\resume.txt' });
  let err = null; try { await pcLire({ chemin: 'C:\\Astrolab\\Saved\\resume.txt' }); } catch (e) { err = e.message; }
  vrai(appels === 1 && err && err.includes('verif-2026-12-07-2150/'), '(a) pc_lire : 2e recherche refusée sans rappeler le PC, listage rendu', `${appels} ${err}`);
  const pcErr = avecFreinIntrouvable('pc_lire', async () => { throw new Error('introuvable sur le PC. Dossier existant le plus proche : C:\\X — contenu : a/'); });
  await pcErr({ chemin: 'C:\\X\\hote_00.png' }).catch(() => {});
  let e2 = null; try { await pcErr({ chemin: 'C:\\X\\hote_00.png' }); } catch (e) { e2 = e.message; }
  vrai(e2 && /Déjà cherché/.test(e2), '(a) erreur levée par l’outil : retenue aussi');
  const pcOk = avecFreinIntrouvable('pc_lire', async () => ({ contenu: 'ok' }));
  vrai((await pcOk({ chemin: 'a' })).contenu === 'ok' && (await pcOk({ chemin: 'a' })).contenu === 'ok', '(a) fichier trouvé : relire reste permis (le frein de lecture s’en charge)');

  // (a) dossier existant le plus proche
  const depot = join(dir, 'Astrolab');
  mkdirSync(join(depot, 'Saved', 'Jacquard', 'verif-2026-12-07-2150'), { recursive: true });
  const n = parentExistant(join(depot, 'Saved', 'resultats', 'resume.txt'));
  vrai(n.includes(join(depot, 'Saved')) && n.includes('Jacquard/'), '(a) chemin faux : dossier existant le plus proche et son contenu', n);
  vrai(parentExistant(join(depot, 'Saved', 'x', 'y.txt'), { permis: () => false }) === '', '(a) dossier non permis : rien de montré');

  // (b) fichiers créés ou modifiés pendant une commande
  writeFileSync(join(depot, 'ancien.txt'), 'x'); utimesSync(join(depot, 'ancien.txt'), new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
  writeFileSync(join(depot, 'modifie.txt'), 'avant'); utimesSync(join(depot, 'modifie.txt'), new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
  mkdirSync(join(depot, 'node_modules', 'p'), { recursive: true });
  const depuis = Date.now();
  // « script » : écrit ses résultats comme verifier-lot-2.ps1
  const v = join(depot, 'Saved', 'Jacquard', 'verif-2026-12-07-2150');
  for (const x of ['resume.txt', 'etat.txt', 'capture.png']) writeFileSync(join(v, x), 'résultat');
  writeFileSync(join(depot, 'modifie.txt'), 'après');
  writeFileSync(join(depot, 'node_modules', 'p', 'bruit.js'), '1');
  const t = fichiersTouches(depot, { depuis });
  const noms = t.fichiers.map(x => x.chemin.split('\\').join('/'));
  vrai(['resume.txt', 'etat.txt', 'capture.png'].every(x => noms.includes(`Saved/Jacquard/verif-2026-12-07-2150/${x}`)), '(b) fichiers écrits par le script : listés avec leur chemin', noms.join(', '));
  vrai(noms.includes('modifie.txt') && !noms.includes('ancien.txt'), '(b) fichier modifié listé, fichier ancien non');
  vrai(!noms.some(x => x.includes('node_modules')), '(b) dossiers lourds ignorés (node_modules…)');
  const tx = texteFichiersTouches(t);
  vrai(/Fichiers créés ou modifiés pendant l'exécution/.test(tx) && tx.includes('resume.txt'), '(b) texte rendu à l’agent', tx);
  const b = fichiersTouches(depot, { depuis, maxEntrees: 2 });
  vrai(b.tronque && /parcours arrêté/.test(texteFichiersTouches(b)), '(b) parcours borné : arrêt signalé, jamais de parcours sans fin');
  vrai(texteFichiersTouches(fichiersTouches(depot, { depuis: Date.now() + 10000 })) === '', '(b) rien de nouveau : rien ajouté à la sortie');

  // Branchements (les serveurs MCP et l'appli du PC ne se lancent pas ici)
  const src = p => readFileSync(new URL(p, import.meta.url), 'utf8');
  const mf = src('../server/mcp-fichiers.mjs'), mc = src('../server/mcp.mjs'), ex = src('../electron/executeur-pc.cjs');
  vrai(/freinIntrouvable\.refus\(quoi, p\)/.test(mf) && /freinIntrouvable\.noter\(quoi, p, n\)/.test(mf), '(a) branché : introuvable de jacquard-fichiers (lire_fichier, lister, chercher)');
  vrai(/avecFreinIntrouvable\('pc_lire'/.test(mc) && /avecFreinIntrouvable\('pc_recuperer_fichier'/.test(mc), '(a) branché : pc_lire et pc_recuperer_fichier');
  vrai(/FT\.parentExistant\(v\.chemin/.test(ex), '(a) branché : pc_lire introuvable sur le PC → dossier existant le plus proche');
  vrai(/texteFichiersTouches\(fichiersTouches\(dossier, \{ depuis \}\)\)/.test(mf), '(b) branché : outil commande');
  vrai(/FT\.texteFichiersTouches\(FT\.fichiersTouches\(dossier, \{ depuis \}\)\)/.test(ex), '(b) branché : executer_sur_pc (appli du PC)');
} finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
