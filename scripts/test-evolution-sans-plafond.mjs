// Fiches Jacquard Évolution SANS plafond (09/12, fiche 22936569627c, règle de l’utilisateur du 08/12 « il ne faudrait pas de
// plafond ») : plus de plafond par jour ni de file d'attente ; dédoublonnage (même signal, empreinte, titre proche, même
// cause) ; seul filet = emballement d'une source (regroupée dans une fiche « Emballement », reprise seule) ; l'ancienne
// file-attente.json est vidée en fiches au démarrage puis retirée. Échoue sur le code d'avant (plafond de 30 / 24 h).
// Lancer : node --no-warnings scripts/test-evolution-sans-plafond.mjs   (léger : aucun serveur, aucun réseau)
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
const dir = mkdtempSync(join(tmpdir(), 'jacquard-sans-plafond-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i.slice(0, 600) : JSON.stringify(i).slice(0, 600)); } };

try {
  const { openDb } = await imp('db.mjs');
  // ============================================================ 3. Jacquard Évolution SANS plafond (09/12, fiche 22936569627c)
  console.log('3. Fiches Évolution sans plafond : dédoublonnage + filet d’emballement');
  const { createAutoAmelioration, PLAFONDS, FICHIER_FILE, EMBALLEMENT: EMB_ } = await imp('auto-amelioration.mjs');
  const EMBALLEMENT = EMB_ || { fiches: 30, fenetre_min: 10 }; // le code d'avant n'en a pas : le test échoue sur ses vérifications
  const { createCompetences } = await imp('competences.mjs');
  const fabriquer = (nom, avantCreation = null) => {
    const d = openDb(join(dir, `${nom}.db`));
    d.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', kind: 'code', niveau: 'edition' });
    const p = d.createProject({ name: 'Projet essai', niveau: 'edition' });
    const fil = d.createThread({ project_id: p.id, title: 'Fil' });
    const bus = new EventEmitter();
    let maintenant = Date.parse('2026-11-30T08:00:00Z');
    const evo = join(dir, nom, 'evolution');
    if (avantCreation) avantCreation(evo);
    const lignes = [];
    const A = createAutoAmelioration({ db: d, competences: createCompetences({ root: ROOT, dataDir: join(dir, nom, 'data'), db: d }), runner: { bus, emit: ev => bus.emit('ev', ev) }, dossierEvolution: () => evo, maintenant: () => maintenant, journal: l => lignes.push(l) });
    return { A, d, p, fil, evo, lignes, avancer: min => { maintenant += min * 60e3; } };
  };
  // Titres sans mot commun (jaccard 0) : n distincts.
  const titreDistinct = i => `Panne q${i}a q${i}b q${i}c observée`;
  check('plus de plafond de fiches par jour ni de taille de file', PLAFONDS.fiches_par_jour === undefined && PLAFONDS.file_max === undefined, PLAFONDS);
  const X = fabriquer('evo1');
  for (let i = 0; i < 60; i++) { const f = X.d.createThread({ project_id: X.p.id, title: `Fil ${i}` }); X.A.evolution({ titre: titreDistinct(i), constat: `constat ${i}`, project_id: X.p.id, thread_id: f.id }); }
  check('60 signalements distincts (60 fils) → 60 fiches, 0 en file, pas de fichier de file', X.A.fiches().length === 60 && X.A.fileAttente().length === 0 && !existsSync(join(X.evo, FICHIER_FILE)) && X.d.raw.prepare(`SELECT COUNT(*) n FROM auto_ameliorations WHERE action = 'en_file'`).get().n === 0, X.A.fiches().length);
  for (let i = 0; i < 60; i++) X.A.evolution({ titre: 'Le widget zorglub disparaît au survol', constat: `constat ${i}`, project_id: X.p.id, thread_id: X.fil.id });
  const zorg = X.A.fiches().filter(x => /zorglub/.test(x.titre));
  check('60 fois le même signalement → 1 fiche, occurrences 60', zorg.length === 1 && zorg[0].occurrences === 60, zorg.map(z => z.occurrences));
  // Même cause = même outil ET titre voisin ; même outil et titre sans rapport → fiche à part.
  const c1 = X.A.evolution({ titre: 'lire_fil coupe le texte des relectures longues', outil: 'lire_fil', project_id: X.p.id, thread_id: X.fil.id });
  const c2 = X.A.evolution({ titre: 'lire_fil coupe le texte des comptes rendus', outil: 'lire_fil', project_id: X.p.id, thread_id: X.fil.id });
  const c3 = X.A.evolution({ titre: 'Mauvais fuseau horaire affiché', outil: 'lire_fil', project_id: X.p.id, thread_id: X.fil.id });
  check('même outil + titre voisin → fusion dans la fiche ouverte ; même outil + titre sans rapport → nouvelle fiche', c2.ok && c2.regroupe && c2.fiche === c1.fiche && !c3.deja && c3.fiche !== c1.fiche, [c1.fiche, c2, c3.fiche]);
  // Seul filet : emballement d'une source.
  const Y = fabriquer('evo2');
  for (let i = 0; i < 60; i++) Y.A.evolution({ titre: titreDistinct(i), constat: `constat ${i}`, project_id: Y.p.id, thread_id: Y.fil.id });
  const fy = Y.A.fiches(), emb = fy.find(x => /^Emballement/.test(x.titre));
  const tous = new Set([...fy.filter(x => x !== emb).map(x => x.titre), ...(emb?.regroupees || [])]);
  check(`emballement : une source qui crée 60 fiches distinctes en quelques minutes → ${EMBALLEMENT.fiches} fiches + 1 fiche « Emballement » qui regroupe les ${60 - EMBALLEMENT.fiches} suivantes, rien de perdu`, !!emb && fy.length === EMBALLEMENT.fiches + 1 && emb.occurrences === 60 - EMBALLEMENT.fiches && [...Array(60).keys()].every(i => tous.has(titreDistinct(i))) && Y.A.fileAttente().length === 0, { n: fy.length, occ: emb?.occurrences });
  check('…une seule ligne au journal, aucune carte ni message dans le fil', Y.lignes.filter(l => /emballement/i.test(l)).length === 1 && !Y.d.listMessages?.(Y.fil.id)?.some?.(m => /emballement/i.test(m.content || '')), Y.lignes.filter(l => /emballement/i.test(l)));
  const autre = Y.A.evolution({ titre: 'Une autre source va bien merci', project_id: Y.p.id, thread_id: Y.d.createThread({ project_id: Y.p.id, title: 'Autre' }).id });
  check('…une autre source n’est pas freinée', autre.ok && !autre.deja && !autre.emballement);
  Y.avancer(EMBALLEMENT.fenetre_min + 1);
  const rep = Y.A.evolution({ titre: titreDistinct(99), project_id: Y.p.id, thread_id: Y.fil.id });
  check('…reprise seule quand la fenêtre a glissé : nouvelle fiche normale', rep.ok && !rep.deja && !rep.emballement, rep);
  // Ancienne file (avant le 09/12) : vidée au démarrage en fiches dédoublonnées, fichier retiré.
  const ancienne = [
    { cle: 'a1', titre: 'Le panneau Récents clignote', constat: 'c1', gravite: 'genant', origine: 'serveur', recue: '2026-12-09T08:00:00Z', occurrences: 32, constats: ['x'] },
    { cle: 'a2', titre: 'La carte expire sans réponse', constat: 'c2', gravite: 'bloquant', origine: 'agent', recue: '2026-12-09T08:01:00Z', occurrences: 3 },
    { cle: 'a3', titre: 'Le panneau Récents clignote encore', constat: 'c3', gravite: 'genant', origine: 'serveur', recue: '2026-12-09T08:02:00Z', occurrences: 1 },
    { cle: 'a4', titre: 'Export PDF vide', constat: 'c4', gravite: 'idee', origine: 'serveur', recue: '2026-12-09T08:03:00Z', occurrences: 1 },
    { cle: 'a5', titre: 'Dictée coupée après dix secondes', constat: 'c5', gravite: 'genant', origine: 'serveur', recue: '2026-12-09T08:04:00Z', occurrences: 2 },
  ];
  const Z = fabriquer('evo3', evo => { mkdirSync(evo, { recursive: true }); writeFileSync(join(evo, FICHIER_FILE), JSON.stringify(ancienne)); });
  const fz = Z.A.fiches(), occ = fz.reduce((n, x) => n + x.occurrences, 0);
  check('ancienne file de 5 entrées → vidée au démarrage : 4 fiches (2 titres voisins fusionnés), 39 occurrences gardées, fichier retiré', fz.length === 4 && occ === 39 && !existsSync(join(Z.evo, FICHIER_FILE)) && Z.A.fileAttente().length === 0 && fz.find(x => /carte expire/.test(x.titre))?.gravite === 'bloquant', fz.map(x => [x.titre, x.occurrences]));
} catch (e) { ko++; console.log('ERREUR', e.stack || e.message); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} console.log(`
${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0); }
