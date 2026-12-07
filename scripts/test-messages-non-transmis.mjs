// Défaut #34 (soirée du 29-30/11) : messages de l’utilisateur « perdus » à 00:48, 00:52 et 00:53 (heure de Paris).
// Ils étaient bien en base (messages 969, 1013, 1024) ; chaque tour avait échoué AVANT l'agent (« un dossier .claude est
// apparu dans le projet », cause corrigée par 7137d37 et 9a004c4, voir scripts/test-cc-writes.mjs), puis le tour suivant
// les donnait à l'agent comme contexte « déjà traité » : il a demandé à l’utilisateur de les renvoyer (message 1036).
// Ce test : 1) la détection pure, sur la suite réelle des messages de la soirée ; 2) un vrai runner avec un faux modèle :
// .claude réglage → deux tours en erreur → .claude retiré → le tour suivant (même un relais automatique) reçoit les deux
// messages comme messages À TRAITER, une seule fois. Aucun appel de modèle.
// Usage : node --no-warnings scripts/test-messages-non-transmis.mjs
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const imp = f => import(pathToFileURL(join(ROOT, 'server', f)).href);
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-nontransmis-'));
process.env.JACQUARD_TEST_DIR = tmp;

// ---------- 1. Détection pure, sur la soirée réelle ----------
const { messagesNonTraites, estMessageHumain, estErreurSeule, ENTETE_RATTRAPE } = await imp('non-transmis.mjs');
const T = '2026-11-29T23:';
const erreur = { usage: null, tools: [], duree_ms: 181, fin: { progres: false } };
const vraie = { usage: { input_tokens: 10 }, tools: [{ name: 'mcp__jacquard__lancer_fil' }] };
const M = (id, role, author, content, meta = null, min = '50:00') => ({ id, role, author, content, meta: meta ? JSON.stringify(meta) : null, created_at: `${T}${min}.000Z` });
const soiree = [
  M(961, 'user', 'proprio', 'Deux TP que je vais te donner…', null, '47:14'),
  M(966, 'assistant', 'claude', 'C\'est lancé : un agent Sonnet par TP…', vraie, '47:59'),
  M(968, 'user', 'jacquard', '⏸ Le fil « TP4 » a besoin de toi…', { relais: { besoin: 'accord:x' } }, '48:10'),
  M(969, 'user', 'proprio', 'D\'ailleurs, la dictée vocale…', null, '48:19'),
  M(970, 'assistant', 'claude', '⚠️ Erreur (Claude (abonnement)) : un dossier .claude est apparu dans le projet : refus par sécurité', erreur, '48:20'),
  M(990, 'user', 'proprio', 'test', null, '49:36'),
  M(992, 'assistant', 'claude', 'Je te reçois bien. Ton message précédent, sur la dictée…', vraie, '49:55'),
  M(1003, 'user', 'proprio', 'pour le TP, récupère tous les TP…', null, '51:37'),
  M(1007, 'assistant', 'claude', 'J\'ai lancé un agent qui relit les TP…', vraie, '51:54'),
  M(1009, 'user', 'jacquard', '⏸ Le fil « TP3 » a besoin de toi…', null, '52:07'),
  M(1013, 'user', 'proprio', 'Ça serait cool de faire un suivi plus précis… ma méthode de travail', null, '52:58'),
  M(1014, 'assistant', 'claude', '⚠️ Erreur (Claude (abonnement)) : un dossier .claude est apparu dans le projet : refus par sécurité', erreur, '52:59'),
  M(1015, 'user', 'jacquard', '✓ Le fil « TP3 » a répondu…', { automatique: true }, '53:02'),
  M(1024, 'user', 'proprio', 'probleme\n\n[Pièces jointes : image.jpg]', null, '53:29'),
  M(1025, 'evenement', 'jacquard', '🔧 Là ça cloche : Reprises répétées…', null, '53:30'),
  M(1026, 'assistant', 'claude', '⚠️ Erreur (Claude (abonnement)) : un dossier .claude est apparu dans le projet : refus par sécurité', erreur, '53:30'),
  M(1031, 'user', 'jacquard', '2 fils ont répondu…', { automatique: true, action: true }, '54:24'),
];
const now = Date.parse('2026-11-29T23:54:25Z');
const r = messagesNonTraites(soiree, { exclure: new Set([1031]), maintenant: now });
check('Soirée du 29/11 : au tour de 00:54 (relais 1031), 1013 et 1024 sont à rattraper, dans l\'ordre', r.map(m => m.id).join() === '1013,1024', r.map(m => m.id));
check('969 n\'est plus rattrapé : une vraie réponse (992) l\'a suivi', !r.some(m => m.id === 969));
check('Les messages automatiques (relais, comptes rendus) ne sont jamais rattrapés', !r.some(m => /^jacquard/.test(m.author)));
check('Au tour de 00:49 (« test »), 969 est rattrapé', messagesNonTraites(soiree.slice(0, 6), { exclure: new Set([990]), maintenant: now }).map(m => m.id).join() === '969');
check('Après la réponse suivante (1036), plus rien à rattraper', messagesNonTraites([...soiree, M(1036, 'assistant', 'claude', 'Les deux TP sont faits…', vraie, '54:53')], { maintenant: now }).length === 0);
check('Message de plus de 24 h : pas rattrapé', messagesNonTraites(soiree, { maintenant: now + 25 * 3600e3 }).length === 0);
check('Erreur seule = texte « ⚠️ Erreur », sans usage ni outil ; une réponse qui a agi puis échoué n\'en est pas une', estErreurSeule(soiree[4]) && !estErreurSeule({ ...soiree[4], meta: JSON.stringify({ tools: [{ name: 'Bash' }] }) }) && !estErreurSeule(soiree[1]));
check('Message humain : proprio (ou un autre compte) ; pas jacquard, fil:…, projet:…', estMessageHumain(soiree[3]) && estMessageHumain({ role: 'user', author: 'u-claire' }) && !estMessageHumain({ role: 'user', author: 'fil:abc' }) && !estMessageHumain({ role: 'user', author: 'projet:jacquard' }) && !estMessageHumain(soiree[2]));

// ---------- 2. Runner réel, faux modèle ----------
const { openDb } = await imp('db.mjs');
const { createContexte } = await imp('contexte.mjs');
const { createArchive } = await imp('archive.mjs');
const { createRunner } = await imp('runner.mjs');
const YAML = (await import('yaml')).default;
const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
regles.roles = { ...(regles.roles || {}), chat: ['faux:x'], tache: ['faux:x'] };
const db = openDb(join(tmp, 'j.db'));
const projets = join(tmp, 'projets');
const contexte = createContexte({ root: ROOT, projetsDir: projets, db, getRegles: () => regles });
const vus = [];
const faux = { id: 'faux', nom: 'Faux', type: 'faux', supportsHistory: false, status: async () => ({ ok: true }),
  async *chat({ prompt }) { vus.push(prompt); yield { type: 'session', id: 'S-faux' }; yield { type: 'text', text: `réponse ${vus.length}` }; yield { type: 'done', usage: { input_tokens: 10, output_tokens: 2 } }; } };
const runner = createRunner({ db, archive: createArchive({ localDir: join(tmp, 'archive') }), contexte, getRegles: () => regles, getProviders: () => ({ list: [faux], byId: { faux } }), root: ROOT, token: 'x', port: 1 });
const th = db.createThread({ project_id: 'jacquard', title: 'Fil' });
const dirP = contexte.projectDir('jacquard');
const tour = (text, author = 'proprio') => runner.runTurn({ thread: db.getThread(th.id), sel: 'faux:x', text, author }).catch(e => e);
await tour('Première demande');
check('Tour normal joué (session ouverte)', vus.length === 1, vus.length);
mkdirSync(join(dirP, '.claude'), { recursive: true }); writeFileSync(join(dirP, '.claude', 'settings.json'), '{"hooks":{}}');
await tour('MESSAGE-METHODE-DE-TRAVAIL');
await tour('MESSAGE-IMAGE-PROBLEME');
const erreurs = db.listMessages(th.id).filter(m => m.role === 'assistant' && /⚠️ Erreur/.test(m.content));
check('.claude avec un réglage : deux tours refusés avant le modèle (comme le 29/11), le modèle n\'a rien reçu', vus.length === 1 && erreurs.length === 2 && erreurs.every(m => /\.claude est apparu/.test(m.content)), erreurs.map(m => m.content));
rmSync(join(dirP, '.claude'), { recursive: true, force: true });
await tour('2 fils ont répondu (relais automatique)', 'jacquard');
const p = vus[1] || '';
const nouveau = p.slice(p.indexOf('<nouveau_message>') >= 0 ? p.indexOf('<nouveau_message>') : 0);
const contexteSeul = p.indexOf('<nouveau_message>') >= 0 ? p.slice(0, p.indexOf('<nouveau_message>')) : '';
check('Tour suivant (relais) : les deux messages sont donnés COMME À TRAITER, avec l\'en-tête « sans réponse »', nouveau.includes('MESSAGE-METHODE-DE-TRAVAIL') && nouveau.includes('MESSAGE-IMAGE-PROBLEME') && nouveau.includes(ENTETE_RATTRAPE), p.slice(0, 1500));
check('… et plus dans le contexte « déjà traité, n\'y réponds pas »', !contexteSeul.includes('MESSAGE-METHODE-DE-TRAVAIL') && !contexteSeul.includes('MESSAGE-IMAGE-PROBLEME'), contexteSeul.slice(0, 800));
check('Ordre gardé : méthode, image, puis le relais', nouveau.indexOf('MESSAGE-METHODE') < nouveau.indexOf('MESSAGE-IMAGE') && nouveau.indexOf('MESSAGE-IMAGE') < nouveau.indexOf('2 fils ont répondu'));
const act = db.raw.prepare(`SELECT texte FROM activity WHERE thread_id = ? AND texte LIKE '%sans réponse%'`).all(th.id);
check('Activité : le rattrapage est noté, une fois par ensemble de messages (le 2e tour en erreur tentait déjà de rattraper le 1er)', act.length === 2 && new Set(act.map(a => a.texte)).size === 2 && /^2 messages de l’utilisateur/.test(act[1].texte), JSON.stringify(act));
await tour('Demande suivante');
check('Tour d\'après : plus de rattrapage (pas de doublon)', vus.length === 3 && !vus[2].includes('MESSAGE-METHODE') && !vus[2].includes(ENTETE_RATTRAPE), vus[2]);

try { rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
