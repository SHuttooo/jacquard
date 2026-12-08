// Tests du bouton « Exécuter » des blocs de commande : serveur (server/commandes-pc.mjs) et appli du PC
// (electron/executeur-pc.cjs), branchés l'un sur l'autre sans réseau. Lancer : node --no-warnings scripts/test-commandes-pc.mjs
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createCommandesPC, CAPACITES_V2 } from '../server/commandes-pc.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const ex = require('../electron/executeur-pc.cjs');
let ok = 0, ko = 0;
const t = (nom, cond, detail = '') => { if (cond) { ok++; console.log('  ✓', nom); } else { ko++; console.log('  ✗', nom, detail); } };

// ---------- base et serveur simulés ----------
const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE pc_travaux (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, project_id TEXT, thread_id TEXT, commande TEXT NOT NULL, dossier TEXT,
  statut TEXT NOT NULL DEFAULT 'pret', sortie TEXT, code INTEGER, cree_le TEXT NOT NULL, fini_le TEXT)`);
db.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT, role TEXT, content TEXT)`);
const CMD_PS = `Move-Item -Force "$HOME\\Documents\\Projets\\outils\\jacquard-ops.sh.nouveau" "$HOME\\Documents\\Projets\\outils\\jacquard-ops.sh"`;
db.prepare(`INSERT INTO messages(thread_id, role, content) VALUES (?, ?, ?)`).run('f1', 'assistant', `Le plus simple :\r\n\r\n\`\`\`powershell\r\n${CMD_PS}\r\n\`\`\`\r\n\r\nEt en bash :\n\n\`\`\`bash\necho bonjour; echo erreur >&2; exit 3\n\`\`\`\n\n\`\`\`bash\nsleep 30\n\`\`\``);
db.prepare(`INSERT INTO messages(thread_id, role, content) VALUES (?, ?, ?)`).run('f1', 'user', '```bash\necho glissée-par-proprio\n```');
const events = [], audits = [];
const etatPC = { associe: true, en_ligne: true, os: 'windows', capacites: [...CAPACITES_V2] };
const cmd = createCommandesPC({ db, emit: e => events.push(e), audit: (x, req) => audits.push({ ...x, req: !!req }), pc: () => etatPC });
const threads = { f1: { id: 'f1', project_id: 'p1' }, f2: { id: 'f2', project_id: 'p-autre' } };
const MOI = { id: 'proprio' };
async function appel(methode, p, corps = {}, U = MOI) {
  let code = 0, rep = null;
  const req = { method: methode, url: p, headers: {} };
  const res = {};
  const json = (_r, c, b) => { code = c; rep = b; };
  const fait = await cmd.routes({ req, res, p: p.split('?')[0], U, readBody: async () => corps, json, owns: (u, pid) => u?.id === 'proprio' && pid === 'p1', threadDe: id => threads[id] });
  return { fait, code, rep };
}

console.log('Serveur : création, vérifications d’accès');
{
  let r = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: CMD_PS, langage: 'powershell' }, { id: 'u-autre' });
  t('un autre compte que le principal est refusé', r.code === 403);
  r = await appel('POST', '/api/pc/commande', { thread_id: 'f2', commande: CMD_PS, langage: 'powershell' });
  t('un fil d’un autre projet est refusé', r.code === 404);
  r = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: 'Remove-Item -Recurse C:\\', langage: 'powershell' });
  t('une commande absente des messages du fil est refusée', r.code === 400 && /ne figure/.test(r.rep.error));
  r = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: 'echo glissée-par-proprio', langage: 'bash' });
  t('une commande écrite par l’utilisateur lui-même (message utilisateur) ne compte pas', r.code === 400);
  r = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: CMD_PS, langage: 'python' });
  t('un langage inconnu est refusé', r.code === 400);
  etatPC.en_ligne = false;
  r = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: CMD_PS, langage: 'powershell' });
  t('PC éteint : refus clair', r.code === 409 && /éteint/.test(r.rep.error));
  etatPC.en_ligne = true; etatPC.capacites = [];
  r = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: CMD_PS, langage: 'powershell' });
  t('appli du PC trop ancienne : refus clair', r.code === 409 && /ancienne/.test(r.rep.error));
  etatPC.capacites = [...CAPACITES_V2];
}

console.log('Serveur : parcours complet (avis du garde → confirmation → exécution)');
{
  const r = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: CMD_PS + '\r\n', langage: 'powershell' });
  t('création : en attente de l’avis du garde', r.code === 200 && r.rep.statut === 'analyse' && r.rep.commande === CMD_PS, JSON.stringify(r.rep));
  const id = r.rep.id;
  t('l’appli ANCIENNE du PC ne reçoit pas la vérification', !cmd.prochain([]).id);
  const a = cmd.prochain(CAPACITES_V2);
  t('l’appli récente reçoit la vérification (mode analyse)', a.id === id && a.mode === 'analyse' && a.langage === 'powershell' && a.origine === 'bouton');
  let c = await appel('POST', `/api/pc/commande/${id}/executer`, {});
  t('impossible d’exécuter avant l’avis du garde', c.code === 409);
  cmd.retour(id, { analyse: { decision: 'deny', raison: 'fichier protégé (jacquard-ops.sh)', dossier: 'C:\\Users\\Camille\\Documents\\Projets', os: 'windows' } });
  c = await appel('GET', `/api/pc/commande/${id}`);
  t('avis reçu : à confirmer, raison visible', c.rep.statut === 'a_confirmer' && c.rep.analyse.decision === 'deny' && /protégé/.test(c.rep.analyse.raison));
  c = await appel('POST', `/api/pc/commande/${id}/executer`, {});
  t('refus du garde : il faut cocher « je comprends »', c.code === 409 && c.rep.avertissement === true);
  c = await appel('POST', `/api/pc/commande/${id}/executer`, { accepte_avertissement: true });
  t('confirmée malgré l’avis : prête, marquée « forcée »', c.code === 200 && c.rep.statut === 'pret' && c.rep.force === true);
  t('journal d’audit : la commande complète, l’avis et le forçage', audits.some(x => x.action === 'pc-commande-executee' && x.id === id && x.commande === CMD_PS && x.garde === 'deny' && x.force === true && x.req));
  const e = cmd.prochain(CAPACITES_V2);
  t('l’appli du PC reçoit l’exécution avec force=true', e.id === id && e.mode === 'executer' && e.force === true);
  let p = cmd.retour(id, { partiel: true, sortie: 'début…' });
  t('sortie au fil de l’eau, pas d’arrêt demandé', p.ok && p.arreter === false && cmd.lire(id).sortie === 'début…');
  c = await appel('POST', `/api/pc/commande/${id}/arreter`, {});
  p = cmd.retour(id, { partiel: true, sortie: 'début… suite' });
  t('« Arrêter » est transmis au PC', c.code === 200 && p.arreter === true);
  cmd.retour(id, { sortie: 'fin', code: 0, duree_ms: 1234 });
  c = await appel('GET', `/api/pc/commande/${id}`);
  t('résultat final gardé (sortie, code, durée)', c.rep.statut === 'fini' && c.rep.code === 0 && c.rep.sortie === 'fin' && c.rep.duree_ms === 1234);
  t('événements envoyés à la page pour ce fil', events.filter(x => x.type === 'pc_commande' && x.commande.id === id).length >= 6);
  c = await appel('GET', '/api/pc/commandes?thread_id=f1');
  t('liste des commandes du fil (pour réafficher les sorties)', c.rep.length === 1 && c.rep[0].id === id);
  c = await appel('POST', `/api/pc/commande/${id}/executer`, { accepte_avertissement: true });
  t('une commande finie ne se relance pas par erreur', c.code === 409);
}

console.log('Serveur : annulation, agents, attente longue');
{
  const r = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: 'echo bonjour; echo erreur >&2; exit 3', langage: 'bash' });
  const c = await appel('POST', `/api/pc/commande/${r.rep.id}/annuler`, {});
  t('annuler avant l’exécution', c.rep.statut === 'annule' && !cmd.prochain(CAPACITES_V2).id);
  // Travail d'un agent (déjà autorisé sur une carte) : l'appli ancienne le reçoit toujours, comme avant.
  db.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, cree_le) VALUES ('proprio', 'p1', 'f1', 'Get-Date', NULL, ?)`).run(new Date().toISOString());
  const v = cmd.prochain([]);
  t('travail d’agent : l’appli ancienne le reçoit (compatibilité)', v.id && v.commande === 'Get-Date' && v.mode === undefined);
  cmd.retour(v.id, { sortie: 'ok', code: 0 });
  t('…et son résultat est rangé comme avant', cmd.lire(v.id).statut === 'fini');
  const t0 = Date.now();
  const attente = cmd.prochainAttente(CAPACITES_V2, 5);
  setTimeout(() => { appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: 'echo bonjour; echo erreur >&2; exit 3', langage: 'bash' }); }, 300);
  const w = await attente;
  t('attente longue : le PC est réveillé dès qu’une commande arrive', w.id && w.mode === 'analyse' && Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
  await appel('POST', `/api/pc/commande/${w.id}/annuler`, {});
  const t1 = Date.now(); const vide = await cmd.prochainAttente(CAPACITES_V2, 1);
  t('attente longue sans travail : rend la main après le délai', !vide.id && Date.now() - t1 >= 900);
}

// ---------- Appli du PC : interpréteurs, sans fenêtre, arrêt, garde ----------
console.log('Appli du PC : lancement des commandes (Linux ici : bash)');
{
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-cmd-'));
  let partiels = 0;
  const r = await ex.executer({ langage: 'bash', commande: 'echo bonjour; echo erreur >&2; exit 3', dossier: dir, surSortie: () => partiels++ });
  t('bash : sortie, erreurs et code de sortie', r.code === 3 && /bonjour/.test(r.sortie) && /erreur/.test(r.sortie) && partiels > 0, JSON.stringify(r));
  const r2 = await ex.executer({ langage: 'bash', commande: 'pwd', dossier: dir });
  t('bash : lancé dans le dossier demandé', r2.sortie.trim().endsWith(basename(dir)));
  const r3 = await ex.executer({ langage: 'bash', commande: `printf '%s' "l'été \\"guillemets\\" $((1+1))"`, dossier: dir });
  t('accents, apostrophes et guillemets passent tels quels', r3.sortie === `l'été "guillemets" 2`, r3.sortie);
  const ctrl = new AbortController();
  const t0 = Date.now();
  const p = ex.executer({ langage: 'bash', commande: 'sleep 30 & sleep 30; echo jamais', dossier: dir, signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 300);
  const r4 = await p;
  t('« Arrêter » coupe la commande et ses enfants', Date.now() - t0 < 5000 && /arrêtée à ta demande/.test(r4.sortie) && !/jamais/.test(r4.sortie));
  const r5 = await ex.executer({ langage: 'bash', commande: 'sleep 5', dossier: dir, dureeMax: 300 });
  t('délai maximal : arrêtée et signalée', /plus de 10 minutes/.test(r5.sortie));
  const r6 = await ex.executer({ langage: 'cmd', commande: 'dir', dossier: dir, plateforme: 'linux' });
  t('cmd hors Windows : message clair, rien de lancé', /que sous Windows/.test(r6.sortie) && r6.code === null);
  const tmp = join(tmpdir(), 'jacquard-commandes');
  t('aucun script temporaire laissé derrière', !existsSync(tmp) || readdirSync(tmp).length === 0);
  // Préparation Windows (sans lancer) : fichiers temporaires et options sans fenêtre.
  const pw = ex.preparer('powershell', CMD_PS, { plateforme: 'win32', dossierTmp: dir });
  const contenu = readFileSync(pw.fichier, 'utf8');
  t('PowerShell : script avec BOM, CRLF, encodage UTF-8 et vrai code de sortie', pw.exe === 'powershell.exe' && pw.args.includes('-File') && pw.args.includes('-NonInteractive') && contenu.startsWith('\ufeff') && contenu.includes('\r\n') && contenu.includes(CMD_PS) && /exit \$LASTEXITCODE/.test(contenu));
  const cm = ex.preparer('cmd', 'echo é', { plateforme: 'win32', dossierTmp: dir });
  t('cmd : chcp 65001 (accents) et /d /c', cm.exe === 'cmd.exe' && cm.args[0] === '/d' && readFileSync(cm.fichier, 'utf8').includes('chcp 65001'));
  const src = readFileSync(join(ROOT, 'electron', 'executeur-pc.cjs'), 'utf8');
  t('toujours windowsHide (aucune fenêtre visible), sauf pc_ouvrir qui ouvre une appli à la demande', src.split('spawn(').slice(1).every(x => x.slice(0, 400).includes('windowsHide: true') || x.startsWith('ap.win')));
}

console.log('Appli du PC : avis du garde (mode classique)');
{
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-garde-'));
  mkdirSync(join(dir, 'sous'), { recursive: true });
  const node = process.execPath;
  const a1 = await ex.avisGarde({ commande: 'ls -la', langage: 'bash', dossier: dir, root: ROOT, node });
  t('commande anodine : le garde la laisserait passer', a1.decision === 'allow', JSON.stringify(a1));
  const a2 = await ex.avisGarde({ commande: 'rm -rf sous', langage: 'bash', dossier: dir, root: ROOT, node });
  t('suppression : un agent devrait demander (ou refusé)', a2.decision !== 'allow' && a2.raison.length > 0, JSON.stringify(a2));
  const a3 = await ex.avisGarde({ commande: 'cat ~/.ssh/id_ed25519', langage: 'bash', dossier: dir, root: ROOT, node });
  t('clé SSH : interdit à un agent', a3.decision === 'deny', JSON.stringify(a3));
  const a4 = await ex.avisGarde({ commande: 'ls', langage: 'bash', dossier: dir, root: join(dir, 'pas-de-jacquard'), node });
  t('garde introuvable : prudence (refus)', a4.decision === 'deny');
}

console.log('Bout en bout : appli du PC ↔ serveur (sans réseau)');
{
  const dir = mkdtempSync(join(tmpdir(), 'jacquard-e2e-'));
  const jeton = join(dir, 'jeton.txt'); writeFileSync(jeton, 'x'.repeat(40));
  const journal = join(dir, 'commandes-pc.jsonl');
  // fetch simulé : /api/pc/travail?attente → prochainAttente ; POST /api/pc/travail/:id → retour
  let empreinteVue = null;
  const fauxFetch = async (url, o = {}) => {
    const u = new URL(url); const caps = String(o.headers?.['x-pc-capacites'] || '').split(',');
    if (o.headers?.['x-pc-garde'] != null) empreinteVue = o.headers['x-pc-garde'];
    let corps;
    if (u.pathname === '/api/pc/travail') corps = await cmd.prochainAttente(caps, Math.min(Number(u.searchParams.get('attente')) || 0, 1));
    else corps = cmd.retour(Number(u.pathname.split('/').pop()), JSON.parse(o.body || '{}'));
    return { status: 200, json: async () => corps };
  };
  // Dossier de Jacquard = <maison>/Jacquard/pc (1/12) : racine de test = <dir>/Documents/Projets.
  const racineE = join(dir, 'Documents', 'Projets'); mkdirSync(racineE, { recursive: true });
  const exe = ex.creerExecuteur({ origin: 'http://nas', jetonFichier: jeton, racine: racineE, root: ROOT, node: process.execPath, journal, fetch: fauxFetch });
  exe.demarrer();
  const r = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: 'echo bonjour; echo erreur >&2; exit 3', langage: 'bash' });
  const id = r.rep.id;
  const attendre = async (cond, ms = 8000) => { const fin = Date.now() + ms; while (Date.now() < fin) { if (cond()) return true; await new Promise(k => setTimeout(k, 100)); } return false; };
  t('le PC donne l’avis du garde', await attendre(() => cmd.lire(id).statut === 'a_confirmer'), cmd.lire(id).statut);
  // #59 : sans dossier précis, le travail tourne dans le dossier dédié de Jacquard (<maison>/Jacquard/pc, 1/12), hors des projets.
  t('avis : commande anodine', JSON.parse(cmd.lire(id).analyse).decision === 'allow' && JSON.parse(cmd.lire(id).analyse).dossier === join(dir, 'Jacquard', 'pc'), cmd.lire(id).analyse);
  await appel('POST', `/api/pc/commande/${id}/executer`, {});
  t('après confirmation : exécutée et résultat remonté', await attendre(() => cmd.lire(id).statut === 'fini'), cmd.lire(id).statut);
  const f = cmd.lire(id);
  t('sortie et code de sortie corrects', f.code === 3 && /bonjour/.test(f.sortie) && /erreur/.test(f.sortie));
  // Garde du PC à jour (07/12 soir) : l'appli envoie l'empreinte de son garde, égale à celle du NAS pour le même code.
  { const { empreinteGarde } = await import('../server/routes-pc.mjs');
    t('empreinte du garde du PC envoyée, égale à celle du serveur (même code)', /^[0-9a-f]{16}$/.test(empreinteVue || '') && empreinteVue === empreinteGarde(ROOT), `${empreinteVue} / ${empreinteGarde(ROOT)}`); }
  // Arrêt depuis la page pendant l'exécution
  const r2 = await appel('POST', '/api/pc/commande', { thread_id: 'f1', commande: 'sleep 30', langage: 'bash' });
  await attendre(() => cmd.lire(r2.rep.id).statut === 'a_confirmer');
  await appel('POST', `/api/pc/commande/${r2.rep.id}/executer`, {});
  await attendre(() => cmd.lire(r2.rep.id).statut === 'en_cours');
  await new Promise(k => setTimeout(k, 600));
  await appel('POST', `/api/pc/commande/${r2.rep.id}/arreter`, {});
  t('« Arrêter » depuis la page coupe la commande sur le PC', await attendre(() => cmd.lire(r2.rep.id).statut === 'fini', 6000) && /arrêtée à ta demande/.test(cmd.lire(r2.rep.id).sortie));
  // Garde : refus sans case cochée → jamais lancé sur le PC, même si le serveur le demandait (défense en profondeur)
  db.prepare(`INSERT INTO pc_travaux(owner, project_id, thread_id, commande, dossier, statut, cree_le, langage, origine, force) VALUES ('proprio', 'p1', 'f1', 'cat ~/.ssh/id_ed25519', NULL, 'pret', ?, 'bash', 'bouton', 0)`).run(new Date().toISOString());
  const idRefus = db.prepare('SELECT max(id) m FROM pc_travaux').get().m;
  cmd.reveiller();
  t('refus du garde non accepté : refusé sur le PC', await attendre(() => cmd.lire(idRefus).statut === 'refuse') && /Refusé sur le PC/.test(cmd.lire(idRefus).sortie));
  t('refus du garde : la sortie dit de changer de méthode (pas la même commande retouchée)', /change de méthode/.test(cmd.lire(idRefus).sortie || '') && /pc_lire|pc_recuperer_fichier/.test(cmd.lire(idRefus).sortie || ''));
  exe.arreter();
  const lignes = readFileSync(journal, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  t('journal du PC : avis, fin et refus notés avec la commande', lignes.some(l => l.etape === 'avis' && l.id === id) && lignes.some(l => l.etape === 'fin' && l.id === id && l.code === 3) && lignes.some(l => l.etape === 'refus' && l.id === idRefus));
}

console.log(`\n${ok} réussis, ${ko} en échec`);
process.exit(ko ? 1 : 0);
