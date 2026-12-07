// Cadrage automatique d'une demande de livrable (01/12, server/cadrage.mjs) : type reconnu sur les VRAIES demandes courtes
// de l’utilisateur, contexte trouvé sur le disque (dernière version, audit, consignes), fils proches, bloc complet puis rappel,
// variante coordinateur, rien pour une question ou un fil incognito, branchement dans le moteur. Sans appel de modèle.
//   node --no-warnings scripts/test-cadrage.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { lireConfigCadrage, detecterLivrable, motsCles, chercherContexte, filsProches, createCadrage } from '../server/cadrage.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 600)); } };
const conf = lireConfigCadrage(ROOT);
check('config/cadrage.yaml lue (actif, 7 types)', conf.actif === true && Object.keys(conf.types || {}).length >= 7, JSON.stringify(Object.keys(conf.types || {})));

// ---------- 1. Type reconnu sur des demandes réelles de l’utilisateur (base, 24/11 → 01/12) ----------
const cas = [
  ['fais-moi la présentation de mon oral', '', 'presentation'],
  ["je voudrais qu'on reprenne la presentation d'anglais que je dois faire. continue, emmene moi dans ce fil", '', 'presentation'],
  ['ok donc la c\'est hyper moche, maintenant que j\'ai mis a jour un peu jacquard, essaye de me faire une meilleure presentation, belle etc.', "Préparer l'oral anglais stage ROB4", 'presentation'],
  ['ok top. maintenant fais moi le rapport comme mes rapports de TP de ML, tu sais en pdf avec mon nom TP4 et M2 en haut, les questions dans l\'ordre', 'TP4 identification (RLS, Kalman)', 'rapport_tp'],
  ['Et aussi, fais-moi un Excel ou un, on ne sait rien, tu le débrouilles, la structure, mais pour faire tous mes comptes, sur cette micro-entreprise', 'Pilote · Administratif micro-entreprise', 'classeur'],
  ['Fais une petite recherche et un petit audit de ces trois posts : est-ce qu\'on pourrait faire la même chose', '', 'recherche'],
];
for (const [texte, titre, attendu] of cas) {
  const d = detecterLivrable({ texte, titre, conf });
  check(`« ${texte.slice(0, 50)}… » → ${attendu}`, d?.type === attendu, JSON.stringify(d && { type: d.type, score: d.score, motifs: d.motifs }));
}
check('Question sans demande de travail → rien', detecterLivrable({ texte: 'où en est la présentation ?', conf }) === null);
check('Remarque sans livrable → rien', detecterLivrable({ texte: 'continue pardon', titre: "Préparer l'oral anglais", conf }) === null);
check('Brief délégué sans verbe reconnu (premier message) → type quand même', detecterLivrable({ texte: '## But\nUne présentation PowerPoint en anglais sur le stage', conf, delegue: true })?.type === 'presentation');
// Indices de code prioritaires (03/12, noté par Évolution : un débogage de code classé « document Word/PDF »).
{
  const cadreCode = [
    ['Corrige le bug : le fichier PDF produit par server/convertir-document.mjs est vide, refais le test ciblé', 'chantier/31 document'],
    ['Débogue la génération du document Word : le commit d’hier casse le test rouge, regarde la branche', ''],
    ['Fais en sorte que convertir_document.mjs produise un vrai fichier docx', ''],
  ];
  for (const [texte, titre] of cadreCode) {
    const d = detecterLivrable({ texte, titre, conf });
    check(`code avant « document » : « ${texte.slice(0, 45)}… » → aucun livrable`, d === null, JSON.stringify(d && { type: d.type, motifs: d.motifs }));
  }
  check('un seul indice faible (« code ») ne suffit pas : vraie demande de document', detecterLivrable({ texte: 'rédige un document Word qui explique le code de la route à ma sœur', conf })?.type === 'document');
  check('config : indices de code présents (fort, detecter, min)', !!conf.code?.fort && !!conf.code?.detecter && Number(conf.code?.min) >= 2);
  const piloteLot = "Chantier Évolution automatique (Pilote Évolution, même méthode que Claude Code). Fiche a27867bc8046 [bloquant] : « Impossible de produire un vrai fichier .xlsx, .docx ou .pdf ». Ton dossier de travail : ton chantier git, branche chantier/<fil>. TESTE : ajoute un test, lance node scripts/tests-cibles.mjs ; commite.";
  check('consigne d’un lot du Pilote (« automatique », « .docx ») : aucun livrable', detecterLivrable({ texte: piloteLot, conf, delegue: true }) === null, JSON.stringify(detecterLivrable({ texte: piloteLot, conf, delegue: true })?.type));
  // Brief réel du 03/12 (fil c0dbd852, Débogueur) : classé « document » puis « mail » (« relance »).
  const briefReel = "# Ton rôle : Débogueur\nTu es le DÉBOGUEUR : pas de correctif avant d'avoir prouvé la cause. 1. Reproduis. Sans reproduction, tu ne pourras pas prouver le correctif : écris d'abord le plus petit test ou la plus petite commande qui montre le bug.\n## But\nCorriger les fiches 37ddcdc1ae42 et 2ec55b7e1f29 : la relance en boucle d'un fil dont le plan est en cours (server/chien-de-garde.mjs). Fais un compte rendu court et un rapport des fiches.";
  check('brief réel du Débogueur (03/12) : ni document ni mail', detecterLivrable({ texte: briefReel, conf, delegue: true }) === null, JSON.stringify(detecterLivrable({ texte: briefReel, conf, delegue: true })?.type));
}
const mc = motsCles("je voudrais qu'on reprenne la presentation d'anglais", "Préparer l'oral anglais stage ROB4");
check('Mots-clés : sujet gardé, mots vides retirés, « rob4 » gardé', mc.includes('presentation') && mc.includes('anglais') && mc.includes('oral') && mc.includes('rob4') && !mc.includes('voudrais') && !mc.includes('reprenne'), mc.join(','));

// ---------- 2. Contexte sur le disque (arborescence du vrai dossier de l'oral) ----------
const tmp = mkdtempSync(join(tmpdir(), 'cadrage-'));
try {
  const proj = join(tmp, 'projets', 'jacquard');
  const oral = join(proj, 'donnees', 'oral-anglais-stage');
  for (const v of ['v3', 'v4', 'v5', 'v6']) mkdirSync(join(oral, v), { recursive: true });
  for (const f of ['audit.md', 'consignes.md', 'presentation-v2.pptx', 'script-oral-v5.md']) writeFileSync(join(oral, f), 'x');
  mkdirSync(join(proj, 'donnees', 'pieces-jointes', '7ee01bb1'), { recursive: true });
  writeFileSync(join(proj, 'donnees', 'pieces-jointes', '7ee01bb1', '2026-11-30-19-50-43-EPU5 2026 - Presentation ROB B.pdf'), 'x');
  mkdirSync(join(proj, 'donnees', 'tp4-identification'), { recursive: true });
  writeFileSync(join(proj, 'donnees', 'tp4-identification', 'rapport.pdf'), 'x');
  const nas = join(tmp, 'nas', 'Travail', 'Stage-ROB4');
  mkdirSync(nas, { recursive: true }); writeFileSync(join(nas, 'Rapport_Stage_ROB4_V2.pdf'), 'x');
  const vieux = Date.now() / 1000 - 86400 * 3; utimesSync(join(oral, 'v3'), vieux, vieux);

  const mots = motsCles('fais-moi la présentation de mon oral', "Préparer l'oral anglais stage ROB4");
  const rel = p => p.slice(proj.length + 1).replace(/\\/g, '/');
  const pistes = chercherContexte({ bases: [{ dir: join(proj, 'donnees'), prof: 3, affichage: rel }, { dir: join(tmp, 'nas', 'Travail'), prof: 2 }], mots });
  const oralP = pistes.find(p => p.affiche === 'donnees/oral-anglais-stage');
  check('Dossier de l\'oral trouvé en premier, avec dernière version v6, audit et consignes', pistes[0] === oralP && /`v6\/`/.test(oralP?.resume) && /audit\.md/.test(oralP?.resume) && /consignes\.md/.test(oralP?.resume), JSON.stringify(pistes.map(p => [p.affiche, p.score, p.resume])));
  check('Consignes en pièce jointe et rapport de stage du NAS trouvés aussi', pistes.some(p => /Presentation ROB B\.pdf$/.test(p.affiche)) && pistes.some(p => /Stage-ROB4$/.test(p.affiche)), JSON.stringify(pistes.map(p => p.affiche)));
  check('Rien de hors sujet (le TP4 n\'est pas proposé)', !pistes.some(p => /tp4/.test(p.affiche)));
  check('Contenu d\'un dossier trouvé non répété (v6/ pas listé à part)', !pistes.some(p => /oral-anglais-stage\/v\d/.test(p.affiche)));
  check('Sans mots-clés : aucune piste', chercherContexte({ bases: [{ dir: proj }], mots: [] }).length === 0);

  // ---------- 3. Fils proches et bloc complet (base réelle de test) ----------
  const db = openDb(join(tmp, 'jacquard.db'));
  const P = id => { try { return db.getProject(id); } catch { return null; } };
  if (!P('jacquard')) db.raw.prepare(`INSERT INTO projects(id, name, kind, created_at) VALUES ('jacquard', 'Jacquard', 'racine', ?)`).run(new Date().toISOString());
  try { db.raw.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = 'jacquard'`).run(); } catch {}
  const now = new Date().toISOString();
  const ajoutFil = (id, title, kind = 'fil') => { db.raw.prepare(`INSERT INTO threads(id, project_id, title, created_at, updated_at) VALUES (?, 'jacquard', ?, ?, ?)`).run(id, title, now, now); try { db.raw.prepare(`UPDATE threads SET kind = ? WHERE id = ?`).run(kind, id); } catch {} return db.getThread(id); };
  ajoutFil('ancien-oral', "Préparer l'oral anglais stage ROB4");
  ajoutFil('autre', 'Cadeaux de Noël 2026');
  const fils = filsProches(db, { thread_id: 'nouveau', project_id: 'jacquard', mots });
  check('Fil proche : l\'ancien fil de l\'oral, pas les autres', fils.length === 1 && fils[0].id === 'ancien-oral', JSON.stringify(fils));

  const journal = [];
  const contexteFaux = { projectDir: () => proj, dossiersProjet: () => [], racines: [{ reel: join(tmp, 'nas', 'Travail'), nom: 'Travail' }] };
  const competencesFausses = { lister: () => ['presentation-soignee', 'presentation-sobre', 'ecrire-pour-utilisateur', 'tp-m2'].map(nom => ({ nom })) };
  const cad = createCadrage({ db, root: ROOT, contexte: contexteFaux, competences: competencesFausses, journal: j => journal.push(j) });
  const th = ajoutFil('nouveau', 'Nouveau fil');
  db.addMessage({ thread_id: th.id, role: 'user', author: 'proprio', content: 'fais-moi la présentation de mon oral' });
  const b1 = cad.pourTour(th, 'fais-moi la présentation de mon oral', { author: 'proprio' });
  check('Bloc complet : type, dossier de l\'oral, v6, audit, fil proche', /<cadrage>/.test(b1) && /présentation/.test(b1) && /donnees\/oral-anglais-stage\//.test(b1) && /v6/.test(b1) && /audit\.md/.test(b1) && /ancien-oral/.test(b1), b1);
  check('Bloc complet : skills à lire, rôles designer + relecteur, critères (planche, durée), vrai .pptx', /presentation-soignee, presentation-sobre/.test(b1) && /designer/.test(b1) && /relecteur/.test(b1) && /planche/.test(b1) && /130 mots/.test(b1) && /\.pptx/.test(b1), b1);
  check('Bloc complet : brief dans le plan du fil, question seulement si bloquante', /plan_du_fil/.test(b1) && /seulement si elle bloque/.test(b1), b1);
  check(`Bloc raisonnable (${b1.length} caractères ≤ 3 500)`, b1.length <= 3500, b1.length);
  check('Journal d\'activité : une ligne « Cadrage : présentation »', journal.length === 1 && /Cadrage : présentation/.test(journal[0].texte), JSON.stringify(journal));
  const b2 = cad.pourTour(th, 'refais la présentation en plus sobre', { author: 'proprio' });
  check('Même livrable redemandé dans le fil : rappel court (dernière version, contrôle)', /Même livrable/.test(b2) && /v6/.test(b2) && b2.length < 900, b2);
  check('Question dans le même fil : rien', cad.pourTour(th, 'tu as fini ?', { author: 'proprio' }) === '');
  check('Message automatique de Jacquard : rien', cad.pourTour(th, 'fais la présentation', { author: 'jacquard' }) === '');
  const inc = { ...ajoutFil('incognito', 'Nouveau fil'), incognito: 1 };
  check('Fil incognito : rien', cad.pourTour(inc, 'fais-moi la présentation de mon oral', { author: 'proprio' }) === '');
  const coord = ajoutFil('principal', 'Jacquard', 'coordinateur');
  const bc = cad.pourTour({ ...coord, kind: 'coordinateur' }, 'fais-moi la présentation de mon oral', { author: 'proprio' });
  check('Conversation principale : délègue à UN fil, écrit au fil existant, message_proprio', /UN fil/.test(bc) && /ecrire_a_un_fil/.test(bc) && /ancien-oral/.test(bc) && /message_proprio: true/.test(bc) && bc.length < 1500, bc);
  const del = ajoutFil('delegue', 'Oral anglais v7');
  db.addMessage({ thread_id: del.id, role: 'user', author: 'projet:jacquard', content: '## But\nUne présentation PowerPoint en anglais sur le stage' });
  check('Premier message d\'un fil délégué (brief sans verbe) : bloc complet', /<cadrage>\nDemande de livrable/.test(cad.pourTour(del, '## But\nUne présentation PowerPoint en anglais sur le stage', { author: 'projet:jacquard' })));
  check('Dossier du livrable : le dossier du sujet trouvé (donnees/oral-anglais-stage), dit dans le bloc', cad.dossierLivrable(th.id) === oral && /Range-le dans `donnees\/oral-anglais-stage\/` \(ton Bash peut y écrire\)/.test(b1), String(cad.dossierLivrable(th.id)));
  check('Présentation : designer et relecteur OBLIGATOIRES', /sous-fils sont OBLIGATOIRES/.test(b1), b1);
  check('Rappel : range la nouvelle version dans le même dossier', /range la nouvelle dans `donnees\/oral-anglais-stage\/`/.test(b2), b2);
  const neuf = ajoutFil('neuf', 'Nouveau fil');
  db.addMessage({ thread_id: neuf.id, role: 'user', author: 'proprio', content: 'x' });
  const bn = cad.pourTour(neuf, 'fais-moi un excel pour mes comptes de vacances', { author: 'proprio' });
  check('Sujet neuf : donnees/excel-vacances/ créé et donné comme dossier du livrable', cad.dossierLivrable('neuf') === join(proj, 'donnees', 'excel-vacances') && existsSync(join(proj, 'donnees', 'excel-vacances')) && /donnees\/excel-vacances\//.test(bn), cad.dossierLivrable('neuf'));
  check('Classeur : délégation non obligatoire (dire pourquoi si on ne délègue pas)', /Si tu ne délègues pas/.test(bn) && !/OBLIGATOIRES/.test(bn));
  check('Conversation principale : pas de dossier de livrable', cad.dossierLivrable('principal') === null);
  const off = createCadrage({ db, root: join(tmp, 'sans-config'), contexte: contexteFaux, competences: competencesFausses });
  check('Sans config (ou actif: false) : rien', off.pourTour(ajoutFil('x', 'Nouveau fil'), 'fais-moi la présentation de mon oral', { author: 'proprio' }) === '');
} finally { rmSync(tmp, { recursive: true, force: true }); }

// ---------- 4. Branchement ----------
const runner = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8'), index = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
check('Moteur : crochets.cadrage appelé hors tours automatiques, ajouté à <etat_actuel>', /crochets\.cadrage && !RE_SUITE_AUTO\.test/.test(runner) && /extraSystem = \[extraSystem, cd\]/.test(runner));
check('Moteur : le bac Bash du fil direct écrit aussi dans le dossier du livrable (sous donnees/ seulement)', /crochets\.dossierLivrable\(thread\.id\)/.test(runner) && /relative\(dirDonnees, d\)/.test(runner) && /ecritureEnPlus: livrable \? \[\.\.\.ecritureEnPlus, livrable\]/.test(runner) && /runner\.crochets\.dossierLivrable = /.test(index));
check('Serveur : createCadrage branché sur runner.crochets.cadrage', /runner\.crochets\.cadrage = /.test(index) && /import \{ createCadrage \} from '\.\/cadrage\.mjs'/.test(index));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
