// Mémoire en arbre (01/12/2026, audit mémoire M1 à M3). Base et dossiers jetables, aucun modèle (petit modèle simulé).
//   M1 remontée : le compte rendu d'un sous-fil → section « Appris des sous-fils » du CARNET.md du parent (1 à 3 lignes,
//      livrable, 8 entrées au plus, même sous-fil remplacé) ; jamais incognito, projet sensible (ou sous-projet), N3 ;
//      la section survit à la coupe d'un carnet trop long.
//   M2 chaîne : bloc racine → parent (but + état), borné, plus proches gardés, ancêtre incognito / sensible masqué.
//   M3 rangement de nuit : fichier protégé jamais réécrit (proposition + ligne du matin) ; autres réécrits seulement si
//      toutes les décisions restent (copie gardée) ; sinon proposition ; sensibles et N3 exclus ; inchangé = pas relu.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { cheminCarnet, blocCarnet, blocChaine, remonterAuParent, extraitCompteRendu, ajouterAppris, separerAppris, carnetBorne, butDuCarnet, APPRIS_MAX, CHAINE_MAX_CAR, CARNET_MAX_CAR } from '../server/carnet.mjs';
import { createRangementMemoires, gardeDecisions, lignesDecision, lireSortie, insupprimables, estInsupprimable } from '../server/memoire-rangement.mjs';
import { confieeAAgent } from '../server/routines.mjs';

let ok = 0, ko = 0;
const vrai = (c, m, d = '') => { if (c) { ok++; console.log('  ok  ', m); } else { ko++; console.log('  ÉCHEC', m, d ? `\n         → ${String(d).slice(0, 600)}` : ''); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-memoire-arbre-'));
const ROOT = join(import.meta.dirname, '..');
let db;
try {
  db = openDb(join(dir, 'j.db'));
  const projectDir = id => join(dir, 'projets', id);
  const fil = (title, parent = null, o = {}) => { const t = db.createThread({ project_id: o.projet || 'jacquard', title, incognito: o.incognito ? 1 : 0 }); if (parent) db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent.id, t.id); return db.getThread(t.id); };

  // ------------------------------------------------------------------ M1
  console.log('M1 — remontée des sous-fils');
  const racine = fil('Préparer le dossier de candidature');
  const enfant = fil('Lettre de motivation', racine);
  const cr = `## Bilan\nLettre écrite et relue : 1 page, ton sobre.\n- Décision : on garde la version courte (L’utilisateur préfère).\n- Détail sans intérêt pour la mémoire\nLivrable : candidatures/lettre-v2.docx\n\`\`\`\ncode inutile\n\`\`\``;
  const f = remonterAuParent({ db, projectDir }, enfant, cr, { date: '2026-12-01' });
  const carnetP = f ? readFileSync(f, 'utf8') : '';
  vrai(f === cheminCarnet({ db, projectDir }, racine), 'l’entrée va dans le CARNET.md du parent', f);
  vrai(/## Appris des sous-fils/.test(carnetP) && /2026-12-01 « Lettre de motivation »/.test(carnetP) && /Lettre écrite et relue/.test(carnetP), 'section « Appris des sous-fils » : date, titre court, ce qui est établi', carnetP);
  vrai(/Décision : on garde la version courte/.test(carnetP) && /livrable : candidatures\/lettre-v2\.docx/.test(carnetP) && !/code inutile|Détail sans intérêt/.test(carnetP), 'décision et livrable gardés ; code et détails laissés', carnetP);
  vrai(carnetP.split('\n').filter(l => l.trim()).length <= 4 + 1, '1 à 3 lignes par sous-fil (+ titre de section)', carnetP);
  // Le carnet existant du parent est gardé ; la section va à la fin.
  writeFileSync(f, `# But\nDossier de candidature complet\n## État\nlettre en cours\n\n${separerAppris(carnetP).appris}\n`);
  remonterAuParent({ db, projectDir }, fil('CV', racine), 'CV mis à jour avec le stage ; décidé : une seule page.', { date: '2026-12-01' });
  const c2 = readFileSync(f, 'utf8');
  vrai(/^# But\nDossier de candidature complet/.test(c2) && /« CV »/.test(c2) && /« Lettre de motivation »/.test(c2), 'carnet du parent gardé, entrées ajoutées dans la section', c2);
  remonterAuParent({ db, projectDir }, enfant, 'Lettre v3 livrée après relecture.', { date: '2026-12-02' });
  const c3 = readFileSync(f, 'utf8');
  vrai((c3.match(/« Lettre de motivation »/g) || []).length === 1 && /Lettre v3 livrée/.test(c3) && !/Lettre écrite et relue/.test(c3), 'même sous-fil : son entrée est remplacée, pas doublée', c3);
  for (let i = 0; i < APPRIS_MAX + 3; i++) remonterAuParent({ db, projectDir }, fil(`Sous-fil ${i}`, racine), `Résultat numéro ${i} établi et vérifié.`);
  const c4 = readFileSync(f, 'utf8');
  vrai((c4.match(/^- /gm) || []).length === APPRIS_MAX && /Sous-fil 10/.test(c4) && !/« Sous-fil 0 »/.test(c4), `plafond : ${APPRIS_MAX} dernières entrées gardées`, c4);
  // Exclusions.
  const pSens = db.createProject({ name: 'Santé', sensible: 1 }); const pSous = db.createProject({ name: 'Rendez-vous', parent_id: pSens.id });
  const rs = fil('Racine sensible', null, { projet: pSens.id }), es = fil('Enfant sensible', rs, { projet: pSens.id });
  const rss = fil('Racine sous-projet', null, { projet: pSous.id }), ess = fil('Enfant sous-projet', rss, { projet: pSous.id });
  const inco = fil('Incognito', racine, { incognito: true }); const pInco = fil('Parent incognito', null, { incognito: true }); const sousInco = fil('Sous incognito', pInco);
  vrai(remonterAuParent({ db, projectDir }, es, 'Rendez-vous établi le 12.') === null && remonterAuParent({ db, projectDir }, ess, 'Résultat établi.') === null, 'projet sensible et sous-projet d’un projet sensible : rien remonté');
  vrai(remonterAuParent({ db, projectDir }, inco, 'Résultat établi en incognito.') === null && remonterAuParent({ db, projectDir }, sousInco, 'Résultat établi.') === null, 'fil incognito (enfant ou parent) : rien remonté');
  vrai(remonterAuParent({ db, projectDir }, fil('Privé', racine), '[N3 privé] détail médical établi') === null && extraitCompteRendu({ titre: 'x', texte: 'voir Suivi/_prive/journal-prive/2026-12.md' }) === null, 'compte rendu qui cite du N3 : rien remonté');
  vrai(!/médical|_prive/.test(readFileSync(f, 'utf8')), 'aucune donnée N3 dans le carnet du parent');
  vrai(remonterAuParent({ db, projectDir }, racine, 'sans parent') === null && extraitCompteRendu({ texte: '  \n ok \n' }) === null, 'fil sans parent, compte rendu vide : rien');
  // Coupe d'un carnet trop long : la section reste.
  const long = `# But\n${'x '.repeat(2500)}\n\n${ajouterAppris('', '- 2026-12-01 « A » (fil abcd1234) : résultat A')}`;
  const b = carnetBorne(long);
  vrai(b.length <= CARNET_MAX_CAR + 200 && /## Appris des sous-fils/.test(b) && /résultat A/.test(b) && /carnet coupé/.test(b), 'carnet trop long : coupé, mais « Appris des sous-fils » gardé', b.slice(-300));
  const blocP = blocCarnet({ db, projectDir }, racine);
  vrai(/<carnet_du_fil chemin=/.test(blocP) && /Appris des sous-fils/.test(blocP), 'le parent voit la section dans son carnet à chaque tour');

  // ------------------------------------------------------------------ M2
  console.log('M2 — chaîne racine → parent');
  const a1 = fil('Projet oral'), a2 = fil('Diapos', a1), a3 = fil('Vidéos', a2), a4 = fil('Montage scène 2', a3);
  mkdirSync(join(cheminCarnet({ db, projectDir }, a1), '..'), { recursive: true });
  writeFileSync(cheminCarnet({ db, projectDir }, a1), '# But\nRéussir l’oral de jeudi\n## État\nen cours');
  mkdirSync(join(cheminCarnet({ db, projectDir }, a2), '..'), { recursive: true });
  writeFileSync(cheminCarnet({ db, projectDir }, a2), 'But : 16 diapos propres\n');
  const ch = blocChaine({ db, projectDir, running: new Set([a3.id]) }, a4);
  const lignes = ch.split('\n').filter(l => l.startsWith('- '));
  vrai(lignes.length === 3 && /racine.*Réussir l’oral de jeudi/.test(lignes[0]) && /16 diapos propres/.test(lignes[1]) && /parent.*Vidéos · au travail/.test(lignes[2]), 'chaîne de la racine au parent : but (carnet ou titre) et état', ch);
  vrai(blocChaine({ db, projectDir }, a1) === '', 'fil racine : pas de chaîne');
  const bloc4 = blocCarnet({ db, projectDir }, a4);
  vrai(/<chaine_du_fil/.test(bloc4) && bloc4.indexOf('<chaine_du_fil') > bloc4.indexOf('<carnet_du_fil'), 'le bloc chaîne suit le carnet (fin de message, hors du préfixe en cache)');
  let bas = a4; for (let i = 0; i < 10; i++) { const t = fil(`Niveau ${i} ${'y'.repeat(150)}`, bas); bas = t; }
  const chL = blocChaine({ db, projectDir }, bas, { max: 600 });
  vrai(chL.length < 800 && /ancêtre\(s\) plus haut non montré/.test(chL) && /parent \(fil/.test(chL) && !/racine \(fil/.test(chL), 'borné : les plus proches gardés, la racine lointaine omise', chL);
  vrai(blocChaine({ db, projectDir }, bas).length <= CHAINE_MAX_CAR + 200, `budget par défaut ${CHAINE_MAX_CAR} caractères`);
  const ai = fil('Secret de famille', null, { incognito: true }), ae = fil('Enfant normal', ai);
  vrai(/privé : non montré/.test(blocChaine({ db, projectDir }, ae)) && !/Secret de famille/.test(blocChaine({ db, projectDir }, ae)), 'ancêtre incognito : masqué');
  const as = fil('Traitement cardiaque', null, { projet: pSens.id }), an = fil('Fil normal', as);
  vrai(!/cardiaque/.test(blocChaine({ db, projectDir }, an)), 'ancêtre d’un projet sensible : masqué');
  vrai(butDuCarnet('# Carnet\n## But\nFaire X\n') === 'Faire X' && butDuCarnet('', 'Titre') === 'Titre' && butDuCarnet('[N3 privé] santé\nAutre chose', 't') === 'Autre chose', 'but : rubrique « But », sinon titre ; jamais une ligne N3');

  // ------------------------------------------------------------------ M3
  console.log('M3 — rangement de nuit des mémoires');
  const ecrireMem = (pid, t) => { mkdirSync(projectDir(pid), { recursive: true }); writeFileSync(join(projectDir(pid), 'memoire.md'), t); };
  const pad = '\n' + Array.from({ length: 40 }, (_, i) => `- note de contexte numéro ${i} sur le projet`).join('\n');
  const DEC = '- Décision : toujours répondre en français\n- l’utilisateur préfère les tableaux courts';
  ecrireMem('jacquard', `# Mémoire de Jacquard\n${DEC}\n- doublon A\n- doublon A${pad}`);
  const pA = db.createProject({ name: 'Bourse' }), pB = db.createProject({ name: 'Cours' }), pN3 = db.createProject({ name: 'Perso' });
  ecrireMem(pA.id, `# Bourse\n${DEC}\n- doublon B\n- doublon B${pad}`);
  ecrireMem(pB.id, `# Cours\n## Décisions\n- TP rendus le vendredi\n- doublon C\n- doublon C${pad}`);
  ecrireMem(pSens.id, `# Santé\n- rendez-vous cardiologue${pad}`);
  ecrireMem(pN3.id, `# Perso\n[N3 privé] histoire de famille${pad}`);
  const appels = [];
  const modele = async ({ prompt }) => {
    appels.push(prompt);
    const m = prompt.match(/<memoire>\n([\s\S]*)\n<\/memoire>/)[1];
    const range = m.replace(/(- doublon \w)\n\1/, '$1');
    return /# Cours/.test(m) ? range.replace('- TP rendus le vendredi\n', '') : '```markdown\n' + range + '\n```';   // Cours : le modèle perd une décision
  };
  const protegeYaml = () => readFileSync(join(ROOT, 'config', 'protege.yaml'), 'utf8');
  let quand = new Date('2026-12-02T03:00:00Z');
  const rg = createRangementMemoires({ db, projectDir, root: ROOT, dataDir: join(dir, 'data'), modele, protegeYaml, reglages: () => ({ actif: true }), maintenant: () => quand });
  const avantJ = readFileSync(join(projectDir('jacquard'), 'memoire.md'), 'utf8'), avantB = readFileSync(join(projectDir(pB.id), 'memoire.md'), 'utf8');
  const r1 = await rg.passer({ forcer: true });
  vrai(readFileSync(join(projectDir('jacquard'), 'memoire.md'), 'utf8') === avantJ && existsSync(join(projectDir('jacquard'), 'memoire.propose.md')) && /Fichier protégé/.test(readFileSync(join(projectDir('jacquard'), 'memoire.propose.md'), 'utf8')), 'projets/jacquard/memoire.md (insupprimable) jamais réécrit : proposition à côté', JSON.stringify(r1));
  vrai(rg.lignesMatin().some(l => /Mémoire de « Jacquard/.test(l) || /memoire\.propose\.md/.test(l)), 'une ligne pour le point du matin', JSON.stringify(rg.lignesMatin()));
  const memA = readFileSync(join(projectDir(pA.id), 'memoire.md'), 'utf8');
  const copies = existsSync(join(dir, 'data', 'memoire-rangement', 'versions', pA.id)) ? readdirSync(join(dir, 'data', 'memoire-rangement', 'versions', pA.id)) : [];
  vrai((memA.match(/doublon B/g) || []).length === 1 && /toujours répondre en français/.test(memA) && copies.length === 1 && /doublon B\n- doublon B/.test(readFileSync(join(dir, 'data', 'memoire-rangement', 'versions', pA.id, copies[0]), 'utf8')), 'projet ordinaire : rangé (doublon regroupé, décisions gardées), copie de l’ancienne version', memA.slice(0, 200));
  vrai(readFileSync(join(projectDir(pB.id), 'memoire.md'), 'utf8') === avantB && /TP rendus le vendredi/.test(readFileSync(join(projectDir(pB.id), 'memoire.propose.md'), 'utf8')) && r1.proposes.some(x => x.projet === pB.id && x.manquent === 1), 'une décision perdue par le modèle : rien écrit, proposition (avec la ligne perdue)', JSON.stringify(r1.proposes));
  vrai(!appels.some(a => /cardiologue|histoire de famille/.test(a)) && r1.exclus.some(x => x.projet === pSens.id) && r1.exclus.some(x => x.projet === pN3.id), 'projet sensible et mémoire N3 : jamais envoyés au modèle', JSON.stringify(r1.exclus));
  const n1 = appels.length; quand = new Date('2026-12-03T03:00:00Z');
  const r2 = await rg.passer();
  vrai(appels.length === n1 && r2.inchanges.length >= 3, 'nuit suivante sans changement : rien n’est relu (empreinte)', `${appels.length} appels, ${JSON.stringify(r2)}`);
  vrai((await createRangementMemoires({ db, projectDir, root: ROOT, dataDir: join(dir, 'data2'), modele, protegeYaml, reglages: () => ({ actif: false }) }).passer()).rien === true, 'coupé par réglage : rien');
  const concurrent = db.createProject({ name: 'Rangement simultané' });
  const initial = '# Notes\n- doublon B\n- doublon B' + pad;
  const recent = initial + '\n- Décision prise pendant le rangement';
  ecrireMem(concurrent.id, initial);
  const concur = createRangementMemoires({ db: { getProject: db.getProject, listProjects: () => [concurrent] }, projectDir, root: ROOT,
    dataDir: join(dir, 'concurrent'), modele: async demande => {
      ecrireMem(concurrent.id, recent);
      return modele(demande);
    } });
  await concur.passer({ forcer: true });
  vrai(readFileSync(join(projectDir(concurrent.id), 'memoire.md'), 'utf8') === recent && !concur.etat().empreintes[concurrent.id], 'une décision ajoutée pendant le rangement est conservée et sera relue');
  // Fonctions pures.
  let profond = pSens;
  for (let i = 0; i < 12; i++) profond = db.createProject({ name: 'Sous-projet ' + i, parent_id: profond.id });
  const profondFil = fil('Dossier interne', racine, { projet: profond.id });
  vrai(remonterAuParent({ db, projectDir }, profondFil, cr) === null, 'la confidentialité du projet ancêtre est héritée au douzième niveau');
  ecrireMem(profond.id, '# Dossier interne' + pad);
  const prive = createRangementMemoires({ db: { getProject: db.getProject, listProjects: () => [profond] },
    projectDir, root: ROOT, dataDir: join(dir, 'profond'), modele: () => { throw Error('appel inattendu'); } });
  vrai((await prive.passer({ forcer: true })).exclus.some(x => x.projet === profond.id), 'le rangement exclut aussi ce descendant avant tout appel');
  vrai(lignesDecision('# x\n- on décide de garder A\n- note\n## Préférences\n- café le matin\n').length === 2, 'lignes de décision : mots ou rubrique Préférences/Décisions');
  vrai(gardeDecisions('- On a décidé : garder A', '# Rangé\n- on a décidé garder A !').ok && !gardeDecisions('- Jamais de mail le soir', '# Rangé\n- rien').ok, 'contrôle simple : chaque décision de l’ancien se retrouve (ponctuation et casse ignorées)');
  vrai(lireSortie('RIEN').rien && lireSortie('court') === null && /^# Mémoire rangée\n- une ligne utile qui reste vraie\n$/.test(lireSortie('```md\n# Mémoire rangée\n- une ligne utile qui reste vraie\n```').texte), 'sortie du modèle : RIEN, illisible, bloc de code');
  vrai(estInsupprimable('/app/data/projets/jacquard/memoire.md', insupprimables(protegeYaml())) && !estInsupprimable('/app/data/projets/bourse/memoire.md', insupprimables(protegeYaml())), 'protege.yaml : projets/jacquard/memoire.md insupprimable, les autres non');
  // Routine.
  const routines = readFileSync(join(ROOT, 'config', 'routines.yaml'), 'utf8');
  vrai(/id: ranger-memoires[\s\S]{0,120}quand: tous les jours 04:00[\s\S]{0,40}type: ranger_memoires/.test(routines) && confieeAAgent({ type: 'ranger_memoires' }) === false, 'routine « ranger-memoires » à 04:00, sans agent (petit modèle seul)');
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { db?.raw.close(); rmSync(dir, { recursive: true, force: true }); }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
