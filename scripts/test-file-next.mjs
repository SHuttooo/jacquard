// File de déploiement de next (03/12, point A, server/file-next.mjs) : ordre, prise par le bon fil seulement, refus des
// autres, verrou qui survit à une réouverture de la base, expiration, libérer → suivant prévenu, contrôle de deployer_next,
// outils cachés si le garde ne les connaît pas, routes agents et interface. Base jetable, aucun modèle, aucun réseau.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createFileNext, controleTour, lireAccordRequis, VERROU_DUREE_MS } from '../server/file-next.mjs';
import { outilsFileNext, NOMS_OUTILS_FILE_NEXT, ROLES_OUTILS_FILE_NEXT } from '../server/mcp-file-next.mjs';
import { routeFileNext, routeFileNextUI, fileNextDe, refusTourDeployer, noterDeploiement } from '../server/routes-file-next.mjs';
import { RETIRES_LOCAL } from '../server/outils-jacquard-local.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-file-next-'));
const chemin = join(dir, 'f.db');

try {
  let db = openDb(chemin);
  const proj = db.createProject({ name: 'Jacquard essai', niveau: 'edition' });
  const A = db.createThread({ project_id: proj.id, title: 'Lot A' }).id;
  const B = db.createThread({ project_id: proj.id, title: 'Lot B' }).id;
  const C = db.createThread({ project_id: proj.id, title: 'Lot C' }).id;
  let horloge = Date.parse('2026-12-03T10:00:00Z');
  const prevenus = [];
  const prevenir = (th, texte) => { prevenus.push({ th, texte }); return true; };
  let f = createFileNext({ db, prevenir, maintenant: () => horloge });

  // ------------------------------------------------------------------ file vide
  check('file vide : deployer_next inchangé (contrôle ok)', f.controle(A).ok === true && f.controle(A).vide === true);
  check('file vide : prendre refusé', f.prendre({ thread_id: A }).ok === false);

  // ------------------------------------------------------------------ ajout et ordre
  const a = f.ajouter({ titre: 'Lot A : file', branche: 'feat/coord-a', accord_requis: 'ok next', thread_id: A, project_id: proj.id });
  const b = f.ajouter({ titre: 'Lot B : autre', branche: 'feat/coord-b', thread_id: B, project_id: proj.id });
  const c = f.ajouter({ titre: 'Lot C : noyau', branche: 'feat/coord-c', accord_requis: 'noyau', thread_id: C, project_id: proj.id });
  check('ajouts acceptés', a.ok && b.ok && c.ok, JSON.stringify([a, b, c]));
  check('ordre : positions croissantes', a.lot.position < b.lot.position && b.lot.position < c.lot.position);
  check('devant : 0 pour A, 2 pour C', a.devant === 0 && c.devant === 2);
  check('accord requis lu (ok next / aucun / noyau)', a.lot.accord.requis && a.lot.accord.type === 'ok next' && !b.lot.accord.requis && c.lot.accord.type === 'noyau');
  check('lireAccordRequis : true → ok next, vide → aucun', lireAccordRequis(true).type === 'ok next' && lireAccordRequis('').requis === 0 && lireAccordRequis('non').requis === 0);
  check('même branche deux fois refusée', f.ajouter({ titre: 'doublon', branche: 'feat/coord-a', thread_id: B }).ok === false);
  check('titre manquant refusé', f.ajouter({ titre: '', branche: 'x/y', thread_id: B }).ok === false);
  const v0 = f.voir();
  check('voir : 3 lots dans l’ordre, tour de A par la file', v0.lots.map(l => l.fil).join() === [A, B, C].join() && v0.tour?.fil === A && v0.tour.par === 'file', JSON.stringify(v0.tour));

  // ------------------------------------------------------------------ prise par le bon fil seulement
  const pb = f.prendre({ thread_id: B });
  check('B ne peut pas prendre : refus qui dit à qui est le tour', !pb.ok && pb.code === 409 && /tour de « Lot A »/.test(pb.error), pb.error);
  check('contrôle deployer_next : B refusé (tour de A)', !f.controle(B).ok && /ce n'est pas ton tour \(tour de « Lot A »/.test(f.controle(B).erreur) && /file_next_voir/.test(f.controle(B).erreur), f.controle(B).erreur);
  check('contrôle deployer_next : A en tête mais SANS verrou → refusé, « prends d’abord la main » (audit croisé)', !f.controle(A).ok && f.controle(A).sansVerrou && /file_next_prendre/.test(f.controle(A).erreur));
  check('A : lot qui n’est pas en tête refusé', f.prendre({ thread_id: A, lot: b.lot.id }).ok === false);
  const pa = f.prendre({ thread_id: A, project_id: proj.id });
  check('A prend la main (2 h)', pa.ok && pa.verrou.fil === A && Date.parse(pa.verrou.expire_le) - horloge === VERROU_DUREE_MS, JSON.stringify(pa));
  check('B refusé pendant que A tient la main', !f.prendre({ thread_id: B }).ok && /tient la main/.test(f.prendre({ thread_id: B }).error));
  check('contrôle deployer_next : C refusé (verrou de A)', !f.controle(C).ok && f.controle(C).tour.thread_id === A);

  // ------------------------------------------------------------------ verrou qui survit à une réouverture
  db.raw.close?.();
  db = openDb(chemin);
  f = createFileNext({ db, prevenir, maintenant: () => horloge });
  check('après réouverture : verrou toujours tenu par A', f.verrou()?.fil === A && f.verrou().vivant && f.controle(A).ok && !f.controle(B).ok);
  check('après réouverture : file intacte', f.voir().lots.length === 3);

  // ------------------------------------------------------------------ prolongation et deployer_next
  horloge += 3600e3;
  const pr = f.prendre({ thread_id: A });
  check('A reprend : main prolongée de 2 h', pr.ok && pr.prolonge && Date.parse(pr.verrou.expire_le) - horloge === VERROU_DUREE_MS);
  const enc = f.deploiementLance(A, { tache: 't42', accord: 'acc-7' });
  check('deployer_next réussi : lot A en_cours avec tâche et accord', enc?.etat === 'en_cours' && enc.tache === 't42' && enc.accord.obtenu === 'acc-7', JSON.stringify(enc));
  check('deployer_next d’un fil sans verrou : rien marqué', f.deploiementLance(B, { tache: 'x' }) === null);

  // ------------------------------------------------------------------ libérer → suivant prévenu
  check('B ne peut pas libérer (pas la main)', f.liberer({ thread_id: B, etat: 'en_service' }).ok === false);
  check('état invalide refusé', f.liberer({ thread_id: A, etat: 'fini' }).ok === false);
  const la = f.liberer({ thread_id: A, etat: 'en_service', note: 'next abc123 en service' });
  check('A libère : lot en_service, verrou rendu', la.ok && la.lot.etat === 'en_service' && !f.verrou(), JSON.stringify(la));
  check('B prévenu dans son fil (une fois, son lot cité)', prevenus.length === 1 && prevenus[0].th === B && /C'est ton tour/.test(prevenus[0].texte) && prevenus[0].texte.includes('feat/coord-b') && la.suivant?.fil === B, JSON.stringify(prevenus));
  check('tour passé à B (il doit encore prendre la main)', f.voir().tour?.fil === B && f.controle(B).sansVerrou && !f.controle(A).ok && !f.controle(A).sansVerrou);

  // ------------------------------------------------------------------ expiration
  const pb2 = f.prendre({ thread_id: B });
  check('B prend la main', pb2.ok);
  horloge += VERROU_DUREE_MS + 1000;
  check('verrou expiré : libre (pas vivant), tour revient à la tête de file (B)', f.verrou()?.vivant === false && f.controle(B).sansVerrou && !f.controle(C).ok && !f.controle(C).sansVerrou);
  const pb3 = f.prendre({ thread_id: B });
  check('B reprend après expiration : nouveau verrou', pb3.ok && !pb3.prolonge && f.verrou().vivant);

  // ------------------------------------------------------------------ retrait de son lot sans la main
  check('C retire un lot qui n’est pas le sien : refus', f.liberer({ thread_id: C, etat: 'retire', lot: b.lot.id }).ok === false);
  const lb = f.liberer({ thread_id: B, etat: 'echec', note: 'tests rouges' });
  check('B libère en échec → C prévenu', lb.ok && lb.lot.etat === 'echec' && prevenus.at(-1).th === C);
  const n = prevenus.length;
  const rc = f.liberer({ thread_id: C, etat: 'retire', lot: c.lot.id });
  check('C retire son lot sans la main ; file vide, personne prévenu', rc.ok && rc.lot.etat === 'retire' && prevenus.length === n && f.voir().lots.length === 0 && f.controle(A).ok);
  check('voir : lots finis gardés', f.voir().finis.length === 3);

  // ------------------------------------------------------------------ contrôle pur
  const lots = [{ id: 1, position: 1, thread_id: 'x', etat: 'en_service' }, { id: 2, position: 2, thread_id: 'y', etat: 'en_attente' }];
  check('controleTour pur : tête active = y (sans verrou : refus « prends la main »), x refusé', controleTour({ lots, thread_id: 'y' }).sansVerrou && !controleTour({ lots, thread_id: 'x' }).ok && !controleTour({ lots, thread_id: 'x' }).sansVerrou);
  check('controleTour pur : y avec son verrou → ok', controleTour({ lots, verrou: { thread_id: 'y', expire_le: '2999-01-01T00:00:00Z' }, thread_id: 'y' }).ok);
  check('controleTour pur : verrou vivant de z prime', !controleTour({ lots, verrou: { thread_id: 'z', expire_le: '2999-01-01T00:00:00Z' }, thread_id: 'y' }).ok);
  check('controleTour pur : verrou expiré ignoré (tour de y, à prendre)', controleTour({ lots, verrou: { thread_id: 'z', expire_le: '2000-01-01T00:00:00Z' }, thread_id: 'y' }).sansVerrou);
  { const vieux = [{ id: 3, position: 1, thread_id: 'w', etat: 'en_cours', maj_le: new Date(Date.now() - 25 * 3600e3).toISOString() }, { id: 4, position: 2, thread_id: 'y', etat: 'en_attente', maj_le: new Date().toISOString() }];
    check('controleTour pur : lot immobile depuis 24 h sauté (fil abandonné)', controleTour({ lots: vieux, thread_id: 'y' }).sansVerrou && !controleTour({ lots: vieux, thread_id: 'w' }).ok && !controleTour({ lots: vieux, thread_id: 'w' }).sansVerrou); }

  // ------------------------------------------------------------------ audit croisé (03/12) : périmé partout, verrou au démarrage
  {
    const db4 = openDb(join(dir, 'audit.db'));
    const p4 = db4.createProject({ name: 'Audit', niveau: 'edition' });
    const [V, W, Z] = ['Vieux', 'Neuf', 'Troisième'].map(t => db4.createThread({ project_id: p4.id, title: t }).id);
    let h = Date.parse('2026-12-03T10:00:00Z');
    const prev = [];
    const f4 = createFileNext({ db: db4, prevenir: (th, texte) => { prev.push(th); return true; }, maintenant: () => h });
    f4.ajouter({ titre: 'Lot vieux', branche: 'feat/vieux', thread_id: V });
    h += 25 * 3600e3;
    f4.ajouter({ titre: 'Lot neuf', branche: 'feat/neuf', thread_id: W });
    check('(b) lot périmé (> 24 h) sauté aussi par tour()', f4.voir().tour?.fil === W);
    check('(b) … par prendre : le fil du vieux lot ne prend pas la main, le suivant si', !f4.prendre({ thread_id: V }).ok && f4.prendre({ thread_id: W }).ok);
    f4.ajouter({ titre: 'Lot 3', branche: 'feat/3', thread_id: Z });
    const lw = f4.liberer({ thread_id: W, etat: 'en_service' });
    check('(b) … et par passerLaMain : le fil du lot 3 est prévenu, pas celui du lot périmé', lw.suivant?.fil === Z && prev.at(-1) === Z && !prev.includes(V));
    // (c) verrou laissé par un redémarrage
    f4.prendre({ thread_id: Z });
    const j = [];
    const r1 = f4.recupererAuDemarrage({ journal: t => j.push(t) });
    check('(c) verrou pris, aucun deployer_next noté → libéré au démarrage, journal', r1.libere && !f4.verrou() && /libéré au démarrage/.test(j[0]) && /aucun déploiement lancé/.test(r1.raison), JSON.stringify(r1));
    f4.prendre({ thread_id: Z }); f4.deploiementLance(Z, { tache: 't1', accord: 'a1', commit: 'abcdef1234' });
    check('(c) deployer_next noté : lot en_cours', f4.voir().lots.find(l => l.fil === Z)?.etat === 'en_cours');
    const r2 = f4.recupererAuDemarrage({ abouti: () => true, journal: t => j.push(t) });
    check('(c) déploiement abouti (commit en service) → verrou gardé', r2.libere === false && f4.verrou()?.fil === Z);
    const r3 = f4.recupererAuDemarrage({ abouti: () => false, journal: t => j.push(t) });
    check('(c) santé revenue sur l’ancien commit (commit pas en service) → verrou libéré, lot remis en attente', r3.libere && !f4.verrou() && f4.voir().lots.find(l => l.fil === Z)?.etat === 'en_attente' && /abcdef12/.test(r3.raison), JSON.stringify(r3));
    check('(c) sans verrou : rien à faire', f4.recupererAuDemarrage() === null);
  }

  // ------------------------------------------------------------------ audit croisé n° 2 (03/12) : reprise réelle, plafond
  {
    const db7 = openDb(join(dir, 'audit2.db'));
    const p7 = db7.createProject({ name: 'Audit 2', niveau: 'edition' });
    const T = ['A', 'B', 'C', 'D', 'E'].map(t => db7.createThread({ project_id: p7.id, title: t }).id);
    let h = Date.parse('2026-12-03T10:00:00Z');
    const f7 = createFileNext({ db: db7, maintenant: () => h, maxVerts: () => 3 });
    // H5 : le rappel de server/index.mjs lit l.deploye_commit sur son PREMIER argument (vue publique).
    f7.ajouter({ titre: 'Lot A', branche: 'feat/a', thread_id: T[0] });
    f7.prendre({ thread_id: T[0] }); f7.deploiementLance(T[0], { tache: 't', accord: 'ok', commit: 'deadbeef12' });
    const vus = [];
    const rA = f7.recupererAuDemarrage({ abouti: l => { vus.push(l.deploye_commit); if (!l.deploye_commit) return null; return false; } });
    check('H5 : deploye_commit visible dans la vue du lot → déploiement non abouti, verrou libéré au démarrage', rA?.libere === true && vus[0] === 'deadbeef12' && !f7.verrou() && f7.voir().lots.find(l => l.fil === T[0])?.etat === 'en_attente', JSON.stringify({ rA, vus }));
    check('H5 : deploye_commit exposé par voir()', f7.voir().lots.find(l => l.fil === T[0])?.deploye_commit === 'deadbeef12');
    // Plafond : les lots manuels périmés ne comptent plus, l'ajout manuel respecte le plafond.
    f7.ajouter({ titre: 'Lot B', branche: 'feat/b', thread_id: T[1] });
    h += 25 * 3600e3; // A et B périmés (manuels, immobiles depuis 25 h)
    f7.ajouter({ titre: 'Lot C', branche: 'feat/c', thread_id: T[2] });
    check('plafond : 2 lots périmés + 1 vivant → file pas pleine (1/3)', !f7.pleine().pleine && f7.pleine().n === 1, JSON.stringify(f7.pleine()));
    check('plafond : ajout manuel accepté tant qu’il reste de la place', f7.ajouter({ titre: 'Lot D', branche: 'feat/d', thread_id: T[3] }).ok && f7.proposerVert({ titre: 'Lot E', branche: 'feat/e', commit: 'eeeeeee1', thread_id: T[4] }).ok);
    const rF = f7.ajouter({ titre: 'Lot F', branche: 'feat/f', thread_id: T[4] });
    check('plafond : ajout manuel refusé quand la file est pleine (3/3), refus clair, rien ajouté', !rF.ok && rF.code === 409 && rF.plein && /file next pleine \(3\/3/.test(rF.error) && !f7.voir().lots.some(l => l.branche === 'feat/f'), JSON.stringify(rF));
  }
  // H6 : liberer rend le verrou et passe la main AVANT le recalage, lancé hors de la réponse.
  {
    const db8 = openDb(join(dir, 'audit3.db'));
    const p8 = db8.createProject({ name: 'Audit 3', niveau: 'edition' });
    const [A, B] = ['A', 'B'].map(t => db8.createThread({ project_id: p8.id, title: t }).id);
    const prevenus = [];
    const f8 = createFileNext({ db: db8, prevenir: th => { prevenus.push(th); return true; } });
    f8.ajouter({ titre: 'Lot A', branche: 'feat/a', thread_id: A }); f8.ajouter({ titre: 'Lot B', branche: 'feat/b', thread_id: B });
    f8.prendre({ thread_id: A });
    let vu = null;
    f8.reglerApresService(() => { vu = { verrou: f8.verrou(), prevenus: [...prevenus] }; });
    const rl = f8.liberer({ thread_id: A, etat: 'en_service' });
    check('H6 : recalage pas lancé dans la réponse de liberer (asynchrone)', rl.ok && vu === null);
    await new Promise(r => setImmediate(r));
    check('H6 : au lancement du recalage, verrou déjà rendu et fil suivant déjà prévenu', vu && !vu.verrou && vu.prevenus.includes(B), JSON.stringify(vu));
  }

  // ------------------------------------------------------------------ outils cachés tant que le garde ne les connaît pas
  const sans = "const OUTILS_JACQUARD = new Set(('lire_fil deployer_next').split(' '));";
  const avec = `const OUTILS_JACQUARD = new Set(('lire_fil deployer_next ${NOMS_OUTILS_FILE_NEXT.join(' ')}').split(' '));`;
  const appels = [];
  const call = (nom, a) => { appels.push(nom); return a; };
  check('garde sans les noms : aucun outil montré', outilsFileNext(call, call, { source: sans }).length === 0);
  const montres = outilsFileNext(call, call, { source: avec });
  check('garde avec les noms : 4 outils montrés', montres.map(x => x.name).join() === NOMS_OUTILS_FILE_NEXT.join());
  montres.find(x => x.name === 'file_next_voir').run({});
  check('outil → appel /api/agent/<nom>', appels[0] === 'file_next_voir');
  check('rôles : coordination, pilote, pilote_code, code, patron', ['coordination', 'pilote', 'pilote_code', 'code', 'patron'].every(r => ROLES_OUTILS_FILE_NEXT.includes(r)));
  check('modèle local : outils retirés (réservés aux coordinateurs)', NOMS_OUTILS_FILE_NEXT.every(n => RETIRES_LOCAL.includes(n)));

  // ------------------------------------------------------------------ routes (agents et interface), instance par base
  const db2 = openDb(join(dir, 'r.db'));
  const p2 = db2.createProject({ name: 'Routes', niveau: 'edition' });
  const X = db2.createThread({ project_id: p2.id, title: 'Fil X' }).id, Y = db2.createThread({ project_id: p2.id, title: 'Fil Y' }).id;
  const evts = [];
  const runner = { emit: e => evts.push(e), logActivity: () => {}, running: new Set(), enqueue: () => {}, runTurn: async ({ thread, text }) => { evts.push({ type: 'tour', thread_id: thread.id, text }); } };
  const rep = () => { const r = {}; return r; };
  const json = (res, code, corps) => { res.code = code; res.corps = corps; return res; };
  const agent = (action, b, th, proprio = 'proprio') => routeFileNext({ db: db2, runner, json, proprio, from: p2.id, th, b, action }, rep());
  check('route : autre compte refusé (403)', agent('file_next_voir', {}, X, 'invite').code === 403);
  check('route : ajouter X puis Y', agent('file_next_ajouter', { titre: 'Lot X', branche: 'feat/x' }, X).code === 200 && agent('file_next_ajouter', { titre: 'Lot Y', branche: 'feat/y' }, Y).code === 200);
  const ry = agent('file_next_prendre', {}, Y);
  check('route : Y prendre → 409 avec le tour', ry.code === 409 && /tour de « Fil X »/.test(ry.corps.error), JSON.stringify(ry));
  check('deployer_next : refus 409 pour Y, et pour X tant qu’il n’a pas pris la main', refusTourDeployer({ db: db2, runner }, Y)?.code === 409 && refusTourDeployer({ db: db2, runner }, X)?.code === 409);
  check('route : X prendre → 200', agent('file_next_prendre', {}, X).code === 200);
  check('deployer_next : X avec le verrou → accepté', refusTourDeployer({ db: db2, runner }, X) === null);
  check('deployer_next réussi : lot de X en_cours', noterDeploiement({ db: db2, runner }, X, { tache: 9, accord: 'a1' })?.etat === 'en_cours');
  const lx = agent('file_next_liberer', { etat: 'en_service' }, X);
  check('route : X libère → Y réveillé (tour lancé dans son fil)', lx.code === 200 && evts.some(e => e.type === 'tour' && e.thread_id === Y && /C'est ton tour/.test(e.text)), JSON.stringify(evts));
  check('instance unique par base', fileNextDe({ db: db2 }) === fileNextDe({ db: db2, runner }));
  // Interface
  const ui = async (p, method, U) => { const res = rep(); const t = await routeFileNextUI({ method }, res, { p, U, json, db: db2, runner }); return { t, ...res }; };
  const g1 = await ui('/api/file-next', 'GET', { id: 'invite' });
  check('UI : autre compte refusé', g1.t && g1.code === 403);
  const g2 = await ui('/api/file-next', 'GET', { id: 'proprio' });
  check('UI : l’utilisateur voit la file (Y en tête)', g2.code === 200 && g2.corps.lots.length === 1 && g2.corps.tour.fil === Y, JSON.stringify(g2.corps));
  const idY = g2.corps.lots[0].id;
  const g3 = await ui(`/api/file-next/${idY}/retirer`, 'POST', { id: 'proprio' });
  check('UI : l’utilisateur retire le lot de Y', g3.code === 200 && g3.corps.lot.etat === 'retire');
  check('UI : autre route ignorée', (await ui('/api/autre', 'GET', { id: 'proprio' })).t === false);
} catch (e) { ko++; console.log('ÉCHEC (exception)', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }

// Lot proposé d'office (Pilote) : jamais périmé pendant qu'il attend « ok next » (03/12).
{ const { lotsVivants } = await import('../server/file-next.mjs'); const vieux = new Date(Date.now() - 3 * 86400e3).toISOString();
  const l = lotsVivants([{ id: 1, etat: 'en_attente', maj_le: vieux, origine: 'pilote' }, { id: 2, etat: 'en_attente', maj_le: vieux, origine: null }]);
  check('lot du Pilote vieux de 3 jours toujours vivant, lot manuel abandonné sauté', l.length === 1 && l[0].id === 1); }

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
