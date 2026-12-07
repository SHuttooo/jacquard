// Modèle imposé à la tâche d'audit (02/12, server/roles-permanents.mjs › choisirModeleTache) : Codex d'abord, Sonnet en
// repli si Codex est indisponible (non connecté, bloqué, quota ≥ 95 %), modèle noté dans l'audit et passé à runTask ;
// le Pilote Évolution garde ce modèle dans le lot. Sans aucun modèle ni abonnement (faux runner, base jetable).
// Usage : node --no-warnings scripts/test-auditeur-modele.mjs
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import YAML from 'yaml';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-auditeur-modele-'));
process.env.JACQUARD_TEST_DIR = join(tmp, 'unit'); mkdirSync(process.env.JACQUARD_TEST_DIR, { recursive: true });

const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createRolesPermanents, choisirModeleTache } = await imp('roles-permanents.mjs');

// ---------- 1. Choix pur ----------
const L = ['codex:gpt-6.2-sol', 'claude:sonnet'];
check('choisirModeleTache : Codex disponible → Codex, sans repli', JSON.stringify(choisirModeleTache(L, () => true)) === JSON.stringify({ sel: 'codex:gpt-6.2-sol', ecartes: [], repli: false }));
const r1 = choisirModeleTache(L, s => !s.startsWith('codex'));
check('choisirModeleTache : Codex indisponible → Sonnet, repli tracé', r1.sel === 'claude:sonnet' && r1.repli && r1.ecartes[0] === 'codex:gpt-6.2-sol', JSON.stringify(r1));
check('choisirModeleTache : rien de disponible → auto (chaîne « tache »)', choisirModeleTache(L, () => false).sel === 'auto');
check('choisirModeleTache : liste vide ou absente → auto sans repli', choisirModeleTache(undefined).sel === 'auto' && choisirModeleTache([]).repli === false);
check('choisirModeleTache : entrée mal formée ignorée, erreur du test = indisponible', choisirModeleTache(['n importe quoi', 'claude:sonnet']).sel === 'claude:sonnet'
  && choisirModeleTache(L, s => { if (s.startsWith('codex')) throw new Error('x'); return true; }).sel === 'claude:sonnet');

// ---------- 2. Définition d'origine ----------
const base = YAML.parse(readFileSync(join(ROOT, 'prompts', 'roles', 'auditeur', 'role.yaml'), 'utf8'));
check('role.yaml : modele_tache = Codex gpt-6.2-sol puis Sonnet', JSON.stringify(base.modele_tache) === JSON.stringify(L), JSON.stringify(base.modele_tache));

// ---------- 3. Lancement réel (faux runner) ----------
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
const db = openDb(join(process.env.JACQUARD_TEST_DIR, 'j.db'));
const racine = db.getProject('jacquard') || db.createProject({ id: 'jacquard', name: 'Jacquard', parent_id: null });
const nextDir = join(tmp, 'jacquard-next'); mkdirSync(nextDir, { recursive: true });
db.createProject({ id: 'jacquard-next', name: 'Jacquard — évolution', parent_id: racine.id, kind: 'code', niveau: 'execution', dossier: nextDir });
const contexte = createContexte({ root: ROOT, projetsDir: join(tmp, 'projets'), db, getRegles: () => regles });

let codexOk = true, quotaCodex = 10;
const lances = [], activite = [];
const faux = {
  bus: new EventEmitter(), emit: () => {}, logActivity: a => activite.push(a),
  runTask: (id, o = {}) => { lances.push({ id, sel: o.sel || 'auto' }); },
  resolveChain: (sel, { role }) => {
    if (role !== 'tache') throw new Error('rôle inattendu');
    const id = sel.split(':')[0];
    if (id === 'codex' && !codexOk) throw new Error('aucun fournisseur disponible pour ce rôle');
    return [{ provider: { id }, model: sel.split(':')[1] }];
  },
  chargeQuota: id => (id === 'codex' ? { pct: quotaCodex } : null),
};
const roles = createRolesPermanents({ root: ROOT, db, runner: faux, contexte, faits: async () => ({ a: 'b' }) });
roles.assurer();
const fin = id => db.updateTask(id, { etat: 'fait' });

const a1 = await roles.lancer('auditeur', { sujet: 'relecture-chantier', origine: 'pilote-evolution:lot-1' });
check('Audit : runTask reçoit sel = codex:gpt-6.2-sol', lances.at(-1)?.sel === 'codex:gpt-6.2-sol', JSON.stringify(lances));
check('Audit : modèle rendu (modele, repli false) et noté dans la table audits', a1.modele === 'codex:gpt-6.2-sol' && a1.repli === false
  && db.raw.prepare(`SELECT modele FROM audits WHERE task_id = ?`).get(a1.task_id)?.modele === 'codex:gpt-6.2-sol');
check('Audit : activité « modèle codex:gpt-6.2-sol » tracée', activite.some(a => a.task_id === a1.task_id && /modèle codex:gpt-6\.2-sol/.test(a.texte)));
fin(a1.task_id);

codexOk = false;
const a2 = await roles.lancer('auditeur', { sujet: 'relecture-chantier' });
check('Codex non connecté : repli sur claude:sonnet, tracé en alerte', a2.modele === 'claude:sonnet' && a2.repli === true && lances.at(-1)?.sel === 'claude:sonnet'
  && activite.some(a => a.task_id === a2.task_id && a.niveau === 'alerte' && /repli : codex:gpt-6\.2-sol indisponible/.test(a.texte)), JSON.stringify(activite.at(-1)));
fin(a2.task_id);

codexOk = true; quotaCodex = 97;
const a3 = await roles.lancer('auditeur', { sujet: 'relecture-chantier' });
check('Codex à 97 % de quota : repli sur claude:sonnet', a3.modele === 'claude:sonnet' && a3.repli === true);
fin(a3.task_id);

// Copie de travail personnelle : elle l'emporte (L’utilisateur peut remettre « auto » ou un autre modèle sans toucher au code).
quotaCodex = 10;
const fDef = join(nextDir, 'donnees', 'roles', 'auditeur.yaml');
writeFileSync(fDef, readFileSync(fDef, 'utf8').replace(/^modele_tache:.*$/m, 'modele_tache: []'));
const a4 = await roles.lancer('auditeur', { sujet: 'relecture-chantier' });
check('modele_tache: [] dans la copie de travail → auto (chaîne « tache »), runTask sans sel', a4.modele === 'auto' && lances.at(-1)?.sel === 'auto');
fin(a4.task_id);

// ---------- 4. Le Pilote garde le modèle de la relecture dans le lot ----------
const pil = readFileSync(join(ROOT, 'server', 'pilote-evolution.mjs'), 'utf8');
check('pilote-evolution.mjs : lancerRelecture note r.modele (et le repli) dans l’audit du lot', /audit: \{ statut: 'lance',[^}]*modele: r\?\.modele/.test(pil) && /repli: r\.ecartes/.test(pil));
const idx = readFileSync(join(ROOT, 'server', 'index.mjs'), 'utf8');
check('index.mjs : la relecture du Pilote passe par rolesPermanents.lancer (donc par modele_tache)', /lancerAudit: o => rolesPermanents\.lancer\('auditeur', o\)/.test(idx));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
