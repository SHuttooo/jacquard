// Test sans navigateur (30/11/2026) : arbre complet des fils (Architecture + panneau de droite), aucune commande dans les lignes de
// fil, tri important / mineur et regroupement par fil de la case « Demandes ».
// Cause des fils manquants, prouvée ici : (1) l'ancienne portée du panneau était n-1 (voir test-en-cours-portee.mjs) ; (2) la vue
// Architecture masquait un parent « fini depuis longtemps » même quand un de ses descendants travaillait, et plafonnait chaque
// projet à 7 (14) lignes ; (3) les fils n'étaient pas rangés sous leur parent.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createCarte } from '../server/carte.mjs';
import { arbreFils } from '../web/arbre-fils.js';
import { boiteDemandes, raisonsImportante } from '../web/demandes-boite.js';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info).slice(0, 400)); } };

// ---------- 1. Serveur : /api/carte donne la profondeur de chaque fil, sur 4 niveaux ----------
const db = openDb(join(mkdtempSync(join(tmpdir(), 'jacquard-arbre-')), 'jacquard.db'));
db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
const racine = db.getProject('jacquard') || db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null });
db.raw.prepare(`UPDATE projects SET owner_id = 'm'`).run();
const p = db.createProject({ name: 'Essai', parent_id: racine.id, but: 'x', owner_id: 'm' });
const mk = (titre, parent) => { const t = db.createThread({ project_id: p.id, title: titre }); if (parent) db.raw.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent, t.id); return t; };
const a = mk('A (fil de l’utilisateur)'), b = mk('B lancé par A', a.id), c = mk('C lancé par B', b.id), d = mk('D lancé par C', c.id);
const E = createCarte({ db, running: new Map() }).etat('m');
const prof = Object.fromEntries(E.fils.map(f => [f.title[0], f.profondeur]));
check('carte : profondeur 0, 1, 2, 3 pour A, B, C, D', prof.A === 0 && prof.B === 1 && prof.C === 2 && prof.D === 3, prof);
check('carte : les 4 fils sont rendus (aucun filtre côté serveur)', E.fils.length === 4, E.fils.length);

// ---------- 2. Navigateur (module pur) : arbre rangé, parent masqué gardé ----------
const il = h => new Date(Date.now() - h * 3600e3).toISOString();
const it = (tid, par, stade, h = 0) => ({ type: 'fil', tid, par, titre: tid, stade, activite: il(h), id: 't:' + tid });
const tout = [it('A', null, 'fait', 100), it('B', 'A', 'fait', 90), it('C', 'B', 'travaille', 1), it('D', 'C', 'attend', 1), it('Z', null, 'travaille', 0)];
const rang = { attend: 0, travaille: 2, fait: 4 };
const tri = (x, y) => rang[x.stade] - rang[y.stade] || new Date(y.activite) - new Date(x.activite);
// Essentiel : seuls C, D, Z passent le filtre ; A et B (finis depuis des jours) seraient masqués et casseraient l'arbre.
const vis = tout.filter(x => x.stade !== 'fait');
const arbre = arbreFils(tout, vis, tri);
check('arbre : les parents masqués sont gardés (A, B) quand un descendant est visible', ['A', 'B', 'C', 'D', 'Z'].every(x => arbre.some(y => y.tid === x)), arbre.map(x => x.tid));
check('arbre : un fil suit son parent et se décale d’un cran', arbre.filter(x => x.tid !== 'Z').map(x => `${x.tid}${x.niv}`).join() === 'A0,B1,C2,D3', arbre.map(x => `${x.tid}${x.niv}`));
check('arbre : sans descendant visible, un vieux fil reste masqué', !arbreFils(tout, [it('Z', null, 'travaille')].concat([]), tri).some(x => x.tid === 'A'));
const cyc = [it('X', 'Y', 'travaille'), it('Y', 'X', 'travaille')];
check('arbre : un cycle ne fait rien disparaître', arbreFils(cyc, cyc, tri).length === 2);

// ---------- 3. Panneau de droite : règle N-1 (01/12), aucune commande en ligne de fil ----------
const src = readFileSync(new URL('../web/panneau-droit.js', import.meta.url), 'utf8')
  .replace("import { enCours, chargerEnCours } from '/en-cours.js';", 'const enCours = () => globalThis.__E; const chargerEnCours = async () => {};')
  .replace("from '/statut-fil.js';", `from '${new URL('../web/statut-fil.js', import.meta.url).href}';`)
  .replace("from '/fils-roles.js';", `from '${new URL('../web/fils-roles.js', import.meta.url).href}';`);
const f = join(mkdtempSync(join(tmpdir(), 'panneau-arbre-')), 'panneau.mjs');
writeFileSync(f, src);
globalThis.document = { addEventListener() {}, querySelectorAll: () => [], getElementById: () => null, hidden: true };
globalThis.CSS = { escape: s => s };
const P = await import((await import("node:url")).pathToFileURL(f).href); // chemin → URL : marche aussi sous Windows
const esc = s => String(s ?? '').replace(/[&<>"]/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[x]));
const nd = (id, parent, etat, h) => ({ id, titre: 'Fil ' + id, etat, project_id: 'jacquard', parent_thread_id: parent, derniere: { texte: 'r' + id, at: il(h) } });
const S = { pid: 'jacquard', special: false, thread: { id: 'T0' }, proj: { donnees: [], taches: [] }, orch: { noeuds: [
  nd('n1', 'T0', 'en_cours', 0), nd('n2', 'n1', 'en_cours', 0), nd('n3', 'n2', 'attend', 0), nd('n4', 'n3', 'fini', 1), nd('n5', 'T0', 'fini', 2), nd('n6', 'T0', 'echec', 3)] } };
globalThis.__E = { agents: [], taches: [], pc: [{ id: 9, thread_id: 'n1', commande: 'npm test --commande-secrete', statut: 'en_cours', cree_le: il(0.1) }],
  processus: [{ pid: 77, ports: [{ port: 5173, ecoute: 'localhost' }], commande: 'vite --serveur-de-test', commande_complete: 'vite', origine: 'fil', fil: 'n2', depuis: il(0.1) }], travaux: [], finis: [], compte_finis: 0, attente: 0 };
P.installerPanneau({ S, esc, ic: () => '', provName: x => x, demandesHtml: () => '', tachesHtml: () => '', compteAttente: () => 0, go() {}, api: async () => ({}) });
const h = P._fluxHtml(), html = h.html + h.attention;
check('panneau : seulement les fils lancés directement depuis le fil courant (n1, n5, n6), pas les N-2 et plus', ['n1', 'n5', 'n6'].every(x => html.includes('Fil ' + x)) && !['n2', 'n3', 'n4'].some(x => html.includes('Fil ' + x + '<')), html.length);
const zone = cle => { const i = h.html.indexOf(`class="pd-sec pd-sec-${cle}"`); if (i < 0) return ''; const j = h.html.indexOf('class="pd-sec pd-sec-', i + 10); return h.html.slice(i, j < 0 ? undefined : j); }; // sections repliables (01/12 soir)
check('panneau : la branche active (n1, dont les sous-fils travaillent) est dans En cours', zone('encours').includes('Fil n1'), zone('encours').length);
check('panneau : les fils finis ou en échec ancien sont dans Inactifs (Terminés), pas dans En cours', zone('inactifs').includes('Fil n5') && zone('inactifs').includes('Fil n6') && !zone('encours').includes('Fil n5'));
const lignesFil = (html.match(/class="pd-l [^"]*pd-proc/g) || []).length;
// Fiche 66e3ee079907 (03/12) : plus aucun processus ni commande dans le panneau, même repliés (« Agents en cours » les garde).
check('panneau : ni processus ni commande de fond, même repliés', !html.includes('en arrière-plan') && lignesFil === 0, lignesFil);
check('panneau : aucune commande visible', !/npm test|vite --serveur/.test(html), html.match(/npm test.{0,80}/)?.[0]);

// ---------- 4. Demandes : important / mineur, regroupement, escalade ----------
const maintenant = Date.parse('2026-11-30T21:00:00Z');
let nid = 0;
const dm = (o = {}) => ({ id: ++nid, statut: 'ouverte', type: 'permission', priorite: 'normale', titre: 'Lire un fichier', thread_id: 'F1', project_id: 'jacquard', fil: 'Fil F1', chaine_fils: ['P1', 'T0'], cree_le: new Date(maintenant - 60e3).toISOString(), ...o });
const r = o => raisonsImportante(dm(o), { maintenant });
check('mineure : accord ordinaire d’un sous-fil, récent', r().length === 0, r());
check('importante : envoi', r({ type: 'envoi' }).includes('envoi'));
check('importante : suppression', r({ type: 'suppression' }).includes('suppression'));
check('importante : argent', r({ titre: 'Payer l’abonnement 12 €' }).includes('argent'));
check('importante : noyau (garde.mjs)', r({ titre: 'Modifier server/garde.mjs' }).includes('noyau'));
check('importante : sortie du périmètre / extérieur', r({ detail: { outil: 'ouvrir_pr', raisons: ['publication'] } }).includes('hors périmètre'));
check('importante : priorité haute', r({ priorite: 'haute' }).includes('urgente'));
check('importante : fil sans parent (personne pour trancher)', r({ chaine_fils: [] }).includes('aucun fil parent pour trancher'));
check('importante : geste que l’utilisateur seul peut faire', r({ attente: 1, type: 'accord' }).includes('geste pour toi'));
check('escalade : mineure non tranchée par le N+1 après 30 min', r({ cree_le: new Date(maintenant - 45 * 60e3).toISOString() }).some(x => /non tranchée/.test(x)));
const lot = [dm(), dm(), dm({ titre: 'Lire un autre fichier' }), dm({ thread_id: 'F2', fil: 'Fil F2', type: 'envoi', titre: 'Mail' }), dm({ thread_id: 'F2', fil: 'Fil F2', type: 'suppression', titre: 'Supprimer x' }),
  dm({ thread_id: 'F3', fil: 'Fil F3', priorite: 'bloquante' }), dm({ statut: 'repondue' })];
const B = boiteDemandes(lot, { maintenant, titreDe: id => 'Parent ' + id });
check('boîte : 3 importantes (envoi, suppression, bloquante), 3 mineures, la répondue ignorée', B.nImportantes === 3 && B.nMineures === 3, [B.nImportantes, B.nMineures]);
check('boîte : regroupées par fil (F2 = 1 groupe de 2, F3 = 1 groupe)', B.importantes.length === 2 && B.importantes.find(g => g.thread_id === 'F2')?.demandes.length === 2, B.importantes.map(g => g.cle));
check('boîte : les mineures sont un seul groupe chez le N+1 nommé', B.mineures.length === 1 && B.mineures[0].n1?.titre === 'Parent P1', B.mineures[0]);
check('anti-surcharge : 50 accords ordinaires d’un fil = 0 importante, 1 groupe', (x => x.nImportantes === 0 && x.mineures.length === 1 && x.nMineures === 50)(boiteDemandes(Array.from({ length: 50 }, () => dm()), { maintenant })));

// Doublons (01/12) : la même commande PC déposée deux fois par le même fil = une carte ; sans cible, jamais fusionnées.
{ const pc = (o = {}) => dm({ type: 'permission', titre: 'Sur ton PC : commande', detail: { outil: 'executer_sur_pc', cible: '$tmp = Join-Path $env:TEMP x; Remove-Item $tmp', differee: 1 }, chaine_fils: [], ...o });
  const X = boiteDemandes([pc(), pc(), pc({ detail: { outil: 'executer_sur_pc', cible: 'Get-ChildItem', differee: 1 } })], { maintenant });
  const g = [...X.importantes, ...X.mineures].find(x => x.thread_id === 'F1');
  check('doublons : même commande du même fil montrée une fois (la plus récente), l’autre commande gardée', g?.demandes.length === 2 && g.masques?.length === 1 && Math.max(...g.demandes.map(d => d.id)) > g.masques[0], g); }

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
