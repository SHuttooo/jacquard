// Trois défauts remontés par le fil Astrolab le 07/12 (fix/pilote-astrolab) :
//  1. Q253 interrompue par un redémarrage : non rejouée (voulu), mais l'agent n'était pas relancé → fil figé 45 min.
//  2. Phrases du Pilote en anglais (« The build ran this time… ») : rappel de langue en fin de prompt et dans la consigne.
//  3. architecture/ARCHITECTURE.md (chemin donné par le brief) jugé « hors périmètre (en dehors de donnees/) ».
import { mkdtempSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, f)).href);
let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };
const dir = mkdtempSync(join(tmpdir(), 'astrolab-0712-'));
delete process.env.JACQUARD_ACCORDS_RELANCER;

try {
  console.log('1. Accord interrompu par un redémarrage (Q253)');
  {
    const { createAccords } = await imp('server/accords.mjs');
    const Q = { id: 253, cle: 'accord:5dd6278464fd', type: 'permission', thread_id: 'fil-pilote', titre: 'Sur ton PC : Get-Content Saved\\compilation.log', statut: 'en_cours',
      detail: JSON.stringify({ differee: 1, outil: 'executer_sur_pc', input: { commande: 'Get-Content Saved\\compilation.log' } }) };
    const statuts = [];
    const raw = { prepare: sql => ({
      all: () => /statut = 'en_cours'/.test(sql) && /differee/.test(sql) ? [{ ...Q }] : [],
      get: () => null,
      run: (...a) => { if (/^UPDATE demandes SET statut/.test(sql)) statuts.push(a[0]); return { changes: 1, lastInsertRowid: 1 }; },
    }) };
    const messages = [], tours = [], glisses = [];
    const db = { raw, getThread: id => id === 'fil-pilote' ? { id, project_id: 'astrolab' } : null, addMessage: m => { messages.push(m); return { id: messages.length, ...m }; } };
    const runner = { running: new Map(), emit: () => {}, logActivity: () => {}, enqueue: (t, texte) => glisses.push(texte), runTurn: o => { tours.push(o); return Promise.resolve(); } };
    createAccords({ db, runner, root: ROOT, delaiRepriseMs: 0 });
    await new Promise(r => setTimeout(r, 50));
    vrai(statuts.includes('echec'), 'Q253 passe en échec (jamais rejouée par le serveur)', JSON.stringify(statuts));
    vrai(messages.some(m => m.role === 'evenement' && /Q253/.test(m.content)), 'une ligne dans le fil le dit');
    vrai(tours.length === 1 && tours[0].thread?.id === 'fil-pilote' && /Q253/.test(tours[0].text) && /redemande-la/.test(tours[0].text), 'l’agent du fil est RELANCÉ (avant : message posé, fil figé)', JSON.stringify({ tours: tours.length, messages: messages.map(m => m.role) }));
    // Le fil tourne déjà (reprise d'un tour au démarrage) : le message est glissé dans son tour, pas de second tour.
    const tours2 = [], glisses2 = [];
    const runner2 = { ...runner, running: new Map([['fil-pilote', {}]]), enqueue: (t, texte) => glisses2.push(texte), runTurn: o => { tours2.push(o); return Promise.resolve(); } };
    createAccords({ db, runner: runner2, root: ROOT, delaiRepriseMs: 0 });
    await new Promise(r => setTimeout(r, 50));
    vrai(tours2.length === 0 && glisses2.length === 1 && /Q253/.test(glisses2[0]), 'fil déjà en cours : message glissé dans son tour, aucun tour en double');
    const src = readFileSync(join(ROOT, 'server', 'accords.mjs'), 'utf8');
    vrai(/delaiRepriseMs = 20000/.test(src) && /t\.unref\?\.\(\)/.test(src), 'relance différée de 20 s par défaut (après la reprise des tours), minuteur sans bloquer l’arrêt');
  }

  console.log('2. Langue');
  {
    const { createContexte, RAPPEL_LANGUE } = await imp('server/contexte.mjs');
    vrai(typeof RAPPEL_LANGUE === 'string' && /français/.test(RAPPEL_LANGUE) && /entre deux outils/.test(RAPPEL_LANGUE) && /The build ran/.test(RAPPEL_LANGUE), 'rappel de langue : français, y compris entre deux outils');
    const { openDb } = await imp('server/db.mjs');
    process.env.JACQUARD_TEST_DIR = dir;
    const db = openDb(join(dir, 'c.db'));
    const projetsDir = join(dir, 'projets'); mkdirSync(projetsDir, { recursive: true });
    const C = createContexte({ root: ROOT, projetsDir, db, getRegles: () => ({}) });
    for (const court of [false, true]) {
      let sp = ''; try { sp = C.systemPrompt({ project_id: 'inexistant', incognito: true, court, threadKind: 'coordinateur' }); } catch (e) { sp = 'ERREUR ' + e.message; }
      vrai(sp.trimEnd().endsWith(RAPPEL_LANGUE), `prompt système ${court ? 'court' : 'complet'} : le rappel de langue est le DERNIER bloc`, sp.slice(-200));
    }
    const pil = readFileSync(join(ROOT, 'prompts', 'roles', 'pilote-projet', 'consigne.md'), 'utf8');
    vrai(/tout en français, y compris tes courtes phrases entre deux outils/.test(pil), 'consigne du rôle Pilote : tout en français, phrases entre deux outils comprises');
    vrai(/^Tu réponds en français/m.test(readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8')), 'règle de tête de prompts/jacquard.md inchangée');
  }

  console.log('3. Périmètre du contrôle de preuve');
  {
    const { SYSTEME_PREUVE } = await imp('server/preuve.mjs');
    vrai(typeof SYSTEME_PREUVE === 'string' && /dossier du PROJET entier, pas seulement donnees\//.test(SYSTEME_PREUVE) && /architecture\/ARCHITECTURE\.md/.test(SYSTEME_PREUVE), 'le vérificateur juge le périmètre sur le projet entier (exemple ARCHITECTURE.md)');
    vrai(/ne juge jamais hors périmètre un fichier parce qu'il est en dehors de donnees\//.test(SYSTEME_PREUVE), 'jamais « hors périmètre » pour la seule raison « en dehors de donnees/ »');
    vrai(/Périmètre strict : l'agent ne modifie QUE ce qui est demandé/.test(SYSTEME_PREUVE), 'périmètre strict gardé (retraits non demandés toujours refusés)');
    const arch = readFileSync(join(ROOT, 'prompts', 'roles', 'architecte', 'consigne.md'), 'utf8');
    vrai(/au chemin que le brief donne/.test(arch) && !/tu écris seulement des fichiers Markdown de plan dans donnees\/\./.test(arch), 'consigne de l’architecte : le chemin du brief d’abord, donnees/ sinon');
    const { analyserPerimetre } = await imp('server/perimetre.mjs');
    const p = analyserPerimetre({ demande: "Écris l'architecture dans architecture/ARCHITECTURE.md", changements: [{ fichier: 'architecture/ARCHITECTURE.md', ajouts: ['# Architecture'] }, { fichier: 'donnees/plan-architecture.md', ajouts: ['renvoi'] }] });
    vrai(!p.hors.length && !p.douteux.length, 'analyse du serveur : un fichier créé à la racine du projet n’est pas hors périmètre', JSON.stringify(p));
  }
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
