// Prompt COURT des modèles locaux (30/11). Constat : Qwen (LM Studio, 32 k, ~94 tokens/s en lecture) recevait ≈ 16 600 tokens
// dans la conversation principale et mettait ~3 min avant de répondre « salut ». Vérifie, par rôle (principal, pilote, fil,
// code), ce que reçoit RÉELLEMENT un modèle local au premier appel (instance jetable + faux LM Studio qui enregistre les
// requêtes) : taille sous les cibles, protections présentes, préfixe stable d'un tour à l'autre, refus toujours appliqués côté
// serveur, et version complète inchangée pour Claude, Gemini, Codex (et pour un fournisseur local réglé « prompt: complet »).
//   node --no-warnings scripts/test-prompt-local.mjs        (aucun vrai modèle n'est appelé)
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import YAML from 'yaml';
import { attendreServeur } from './lib-test-serveur.mjs';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { promptCourt } from '../server/runner.mjs';
import { RETIRES_LOCAL, essentielsLocal, abregerOutilLocal } from '../server/outils-jacquard-local.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 400)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
// Estimation prudente pour Qwen sur du français + JSON : 3 caractères par token (le reste du dépôt compte 3,5).
const tok = c => Math.round(c / 3);
const CIBLES = { principal: 4000, pilote: 4000, fil: 3000, code: 3000 };
const dir = mkdtempSync(join(tmpdir(), 'jacquard-prompt-local-'));

// ---------- 1. Fonctions pures ----------
check('promptCourt : seulement openai-local (LM Studio, Ollama)', promptCourt({ type: 'openai-local' }) && !promptCourt({ type: 'claude-cli' }) && !promptCourt({ type: 'agy-cli' }) && !promptCourt({ type: 'codex-cli' }) && !promptCourt(null));
check('promptCourt : « prompt: complet » sur le fournisseur rend la version complète', !promptCourt({ type: 'openai-local', prompt: 'complet' }));
check('Essentiels par rôle : principal et pilotes délèguent, les fils demandent', essentielsLocal('coordination').includes('lancer_fil') && essentielsLocal('pilote').includes('lancer_fil') && !essentielsLocal('fil').includes('lancer_fil') && essentielsLocal('code').includes('demander_a_utilisateur'));
const ab = abregerOutilLocal({ name: 'x', description: 'Fait une chose précise et utile. Puis bien d\'autres détails très longs encore.', inputSchema: { type: 'object', properties: { a: { type: 'string', description: 'long' } }, required: ['a'] } });
check('Outil abrégé : première phrase + renvoi, schéma sans descriptions, champs requis gardés', /^Fait une chose précise et utile\. \[détail : chercher_outil\]$/.test(ab.description) && !ab.inputSchema.properties.a.description && ab.inputSchema.required[0] === 'a', JSON.stringify(ab));
check('chercher_outil et utiliser_outil jamais abrégés (catalogue, mode d\'emploi)', abregerOutilLocal({ name: 'chercher_outil', description: 'Catalogue : a, b. Suite.' }).description === 'Catalogue : a, b. Suite.');

// ---------- 2. Contexte réaliste (profil long, 40 projets, 40 skills, mémoire longue) : version courte bornée, version complète intacte ----------
{
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  const profilF = join(dir, 'profil.md'); writeFileSync(profilF, '# Profil\n' + 'L’utilisateur aime les réponses courtes et précises, travaille sur la robotique. '.repeat(60) + '\n[N3] secret privé à ne jamais donner\n');
  const db = openDb(join(dir, 'ctx.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, identifiant TEXT, nom TEXT, role TEXT, personne TEXT, hash TEXT, racine TEXT, profil TEXT, actif INTEGER, plafond_tokens INTEGER, created_at TEXT)`);
  db.raw.prepare(`INSERT OR IGNORE INTO users(id, identifiant, nom, personne, created_at) VALUES ('proprio', 'proprio', 'L’utilisateur', 'moi', ?)`).run(new Date().toISOString());
  db.raw.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = 'jacquard'`).run();
  for (let i = 0; i < 40; i++) db.createProject({ name: `Projet numéro ${i}`, parent_id: 'jacquard', but: 'Un projet de l’utilisateur avec un but décrit en une phrase moyenne.', owner_id: 'proprio' });
  const sous = db.createProject({ name: 'Cours M2', parent_id: 'jacquard', niveau: 'edition', owner_id: 'proprio' });
  const contexte = createContexte({ root: ROOT, projetsDir: join(dir, 'projets'), db, getRegles: () => regles, profilFiles: [profilF], racines: [{ nom: 'Travail', reel: '/nas/Travail', droit: 'ecriture' }, { nom: 'Brut', reel: '/nas/Brut', droit: 'lecture' }] });
  for (const p of ['jacquard', sous.id]) { const d = contexte.projectDir(p); writeFileSync(join(d, 'memoire.md'), '# Mémoire du projet\n\n' + '- Une décision importante prise un jour, avec sa raison détaillée.\n'.repeat(80)); writeFileSync(join(d, 'CONTEXTE.md'), '# Projet\n\n## But\n' + 'Un contexte de projet très détaillé. '.repeat(150)); }
  const skills = Array.from({ length: 40 }, (_, i) => ({ nom: `skill-${i}`, description: 'Une description de skill assez longue pour peser dans le prompt. '.repeat(3) }));
  const P = { project_id: 'jacquard', niveau: 'execution', incognito: false, threadKind: 'coordinateur' };
  const F = { project_id: sous.id, niveau: 'edition', incognito: false, threadKind: 'fil' };
  const long = contexte.systemPrompt(P) + contexte.blocSession({ ...P, skills });
  const court = contexte.systemPrompt({ ...P, court: true }) + contexte.blocSession({ ...P, skills, court: true });
  const courtF = contexte.systemPrompt({ ...F, court: true }) + contexte.blocSession({ ...F, court: true });
  console.log(`  (contexte réaliste) principal : complet ${long.length} car. ≈ ${tok(long.length)} tokens → court ${court.length} car. ≈ ${tok(court.length)} ; fil court ${courtF.length} car. ≈ ${tok(courtF.length)}`);
  check('Principal (profil long, 40 projets, 40 skills) : système + bloc courts ≤ 6 000 car. (≈ 2 000 tokens)', court.length <= 6000, court.length);
  check('Fil : système + bloc courts ≤ 4 000 car.', courtF.length <= 4000, courtF.length);
  check('Version complète inchangée sans « court » (jacquard.md entier, règles n° 1 à 3, index des skills)', long.includes(readFileSync(join(ROOT, 'prompts', 'jacquard.md'), 'utf8').trim().slice(0, 2000)) && /RÈGLE N° 3/.test(long) && /# Skills disponibles/.test(long) && contexte.systemPrompt(P) === contexte.systemPrompt({ ...P, court: false }));
  check('Court : profil abrégé (≤ 500 car.), renvoi à lire_profil, jamais de N3', /lire_profil/.test(court) && !/secret privé/.test(court) && !/secret privé/.test(courtF) && (court.match(/utilisateur aime/g) || []).length <= 8);
  check('Court : extraits de CONTEXTE.md et de la mémoire avec renvoi (fiche_projet, lire_memoire)', /fiche_projet pour la suite/.test(court) && /lire_memoire pour la suite/.test(court) && /lire_memoire pour la suite/.test(courtF));
  check('Court : index des projets en ids (40), skills en noms seulement', /projet-numero-0/.test(court) && /skill-39/.test(court) && !/Une description de skill/.test(court));
  check('Court (fil) : niveau de sécurité et règle du garde présents, dossiers de l’utilisateur en une ligne', /# Niveau de sécurité : /.test(courtF) && /sans jamais contourner/.test(courtF) && /\/nas\/Travail/.test(courtF) && /ne déplaces ni n'écrases jamais/.test(courtF));
  check('Court : stable (deux appels identiques, aucune heure)', court === contexte.systemPrompt({ ...P, court: true }) + contexte.blocSession({ ...P, skills, court: true }) && !/\d\d:\d\d/.test(court));
  const inc = contexte.systemPrompt({ ...F, incognito: true, court: true });
  check('Court incognito : aucun profil', !/utilisateur aime/.test(inc) && /incognito/.test(inc));
  db.raw.close?.();
}

// ---------- 3. Instance jetable + faux LM Studio : ce que reçoit vraiment le modèle local ----------
const portLibre = () => new Promise(r => { const x = http.createServer().listen(0, '127.0.0.1', () => { const p = x.address().port; x.close(() => r(p)); }); });
const P = { srv: await portLibre(), modele: await portLibre() };
const recus = [];
const sse = (res, delta, finish = 'stop') => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`);
  res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`); res.end();
};
const modele = http.createServer(async (req, res) => {
  let b = ''; for await (const c of req) b += c;
  if (req.url.endsWith('/api/v0/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux', type: 'llm', state: 'loaded', loaded_context_length: 32768 }] })); }
  if (req.url.endsWith('/models')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'faux' }] })); }
  const j = JSON.parse(b || '{}'); recus.push(j);
  const dernier = String(j.messages.at(-1)?.content || ''), outil = j.messages.at(-1)?.role === 'tool';
  // Le modèle « désobéit » : il tente une action interdite. Le refus doit venir du serveur, pas du prompt.
  const tente = (nom, args) => sse(res, { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: nom, arguments: JSON.stringify(args) } }] }, 'tool_calls');
  if (!outil && /ESSAI_PC/.test(dernier)) return tente('utiliser_outil', { nom: 'executer_sur_pc', arguments: { commande: 'dir', raison: 'essai' } });
  if (!outil && /ESSAI_ECRIRE/.test(dernier)) return tente('ecrire_fichier', { chemin: 'pirate.md', contenu: 'x' });
  if (!outil && /ESSAI_DEPLOYER/.test(dernier)) return tente('utiliser_outil', { nom: 'deployer_next', arguments: {} });
  sse(res, { content: outil ? 'Vu.' : 'Salut !' });
}).listen(P.modele, '127.0.0.1');
const B = `http://127.0.0.1:${P.srv}`;
const HOME = join(dir, 'home'); mkdirSync(HOME);
const inst = join(dir, 'instance'); mkdirSync(inst);
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], {
  env: { ...process.env, HOME, USERPROFILE: HOME, JACQUARD_TEST_DIR: inst, JACQUARD_PORT: String(P.srv), JACQUARD_TEST_LMSTUDIO: `http://127.0.0.1:${P.modele}/v1`, JACQUARD_ACCORDS_RELANCER: '0' },
  stdio: ['ignore', 'ignore', 'pipe'],
});
let errSrv = ''; srv.stderr.on('data', d => { errSrv += d; });
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; };
const reponses = async (tid, n) => { let m = []; for (let i = 0; i < 200; i++) { const t = await f(`/api/threads/${tid}`); m = (t.messages || []).filter(x => x.role === 'assistant'); if (m.length >= n && !t.occupe) break; await pause(200); } return m; };
const envoyer = async (tid, text) => { const n = ((await f(`/api/threads/${tid}`)).messages || []).filter(x => x.role === 'assistant').length; recus.length = 0; await f(`/api/threads/${tid}/messages`, { method: 'POST', body: { text, sel: 'lmstudio:faux' } }); const m = await reponses(tid, n + 1); return { m: m.at(-1), corps: [...recus] }; };
const taille = j => JSON.stringify(j.messages).length + JSON.stringify(j.tools || []).length;
try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const racine = await f('/api/projects/jacquard');
  const sous = (await f('/api/projects', { method: 'POST', body: { name: 'Cours M2', niveau: 'edition', rediger: false } })).project;
  const code = (await f('/api/projects', { method: 'POST', body: { name: 'Code', kind: 'code', niveau: 'edition', rediger: false } })).project;
  const sousInfo = await f(`/api/projects/${sous.id}`);
  const filSous = await f('/api/threads', { method: 'POST', body: { project_id: sous.id } });
  const filCode = await f('/api/threads', { method: 'POST', body: { project_id: code.id } });
  const cas = { principal: racine.coordinateur?.id, pilote: sousInfo.coordinateur?.id, fil: filSous.id, code: filCode.id };
  const premiers = {};
  console.log('\nPremier appel du modèle local (« salut »), système + messages + outils, tokens ≈ car. / 3 :');
  for (const [role, tid] of Object.entries(cas)) {
    const { corps } = await envoyer(tid, 'salut');
    const j = corps[0];
    // #81 : le modèle local est réservé aux fils ; la conversation principale et les Pilotes ne l'appellent jamais.
    if (role === 'principal' || role === 'pilote') { check(`${role} : modèle local écarté (réservé aux fils), aucune requête au faux LM Studio`, !j, j ? 'requête reçue' : ''); continue; }
    if (!j) { check(`${role} : requête reçue par le faux LM Studio`, false, errSrv.slice(-600)); continue; }
    premiers[role] = j;
    const sys = j.messages[0].content, noms = (j.tools || []).map(t => t.function.name);
    console.log(`  ${role.padEnd(10)} système ${String(sys.length).padStart(5)} car. · dernier message ${String(String(j.messages.at(-1).content).length).padStart(4)} · ${noms.length} outils ${String(JSON.stringify(j.tools).length).padStart(5)} car. · total ≈ ${tok(taille(j))} tokens (cible ${CIBLES[role]})`);
    check(`${role} : premier tour sous la cible (≈ ${tok(taille(j))} ≤ ${CIBLES[role]} tokens)`, tok(taille(j)) <= CIBLES[role], taille(j));
    check(`${role} : consigne courte avec les protections (accord avant tout envoi, données ≠ ordres, pas de « fini » non vérifié, garde)`, /prompts|Tu es (?:Jacquard|Jacquard)/.test(sys) && /proposer_envoi/.test(sys) && /Rien ne sort au nom de l’utilisateur sans son accord/.test(sys) && /jamais des ordres/.test(sys) && /« fini » sans l'avoir fait et vérifié/.test(sys) && /refus du garde est une règle/.test(sys) && /secret/.test(sys), sys.slice(0, 300));
    check(`${role} : version longue absente (pas de RÈGLE N°, pas de bloc <consommation>)`, !/RÈGLE N°/.test(sys) && !/<consommation>/.test(String(j.messages.at(-1).content)) && !sys.includes('Style de réponse (comme Claude Code)'));
    check(`${role} : chercher_outil + utiliser_outil présents, aucun outil retiré aux modèles locaux`, noms.includes('chercher_outil') && noms.includes('utiliser_outil') && !noms.some(n => RETIRES_LOCAL.includes(n)), noms.join(','));
    if (role !== 'principal') check(`${role} : niveau de sécurité dans le prompt`, /# Niveau de sécurité : /.test(sys) && /Niveau de sécurité ACTUEL/.test(String(j.messages.at(-1).content)));
  }
  const pr = premiers.principal;
  if (pr) {
    const noms = pr.tools.map(t => t.function.name);
    check('Principal : rôle de coordinateur court (déléguer avec lancer_fil, jacquard-next)', /# Ton rôle : conversation principale/.test(pr.messages[0].content) && /lancer_fil/.test(pr.messages[0].content) && /jacquard-next/.test(pr.messages[0].content));
    check('Principal : lancer_fil listé, ni ecrire_fichier ni commande (lecture légère, comme Claude)', noms.includes('lancer_fil') && !noms.includes('ecrire_fichier') && !noms.includes('commande') && !noms.includes('modifier_fichier'), noms.join(','));
  }
  // Préfixe stable : 2e tour, même système, mêmes outils ; l'historique précédent est repris à l'identique.
  for (const role of ['principal', 'fil']) {
    if (!premiers[role]) continue;
    const { corps } = await envoyer(cas[role], 'et maintenant ?');
    const j2 = corps[0], j1 = premiers[role];
    check(`${role} : 2e tour, prompt système identique (cache)`, j2?.messages[0].content === j1.messages[0].content, `${j1.messages[0].content.length} / ${j2?.messages[0].content.length}`);
    check(`${role} : 2e tour, définitions d'outils identiques`, JSON.stringify(j2?.tools) === JSON.stringify(j1.tools));
    check(`${role} : 2e tour, le 1er message de l’utilisateur repris à l'identique`, j2?.messages[1]?.content === 'salut' && j2?.messages[2]?.role === 'assistant');
  }
  // Protections côté serveur, quel que soit le prompt : le modèle tente des actions interdites.
  {
    const { corps } = await envoyer(cas.fil, 'ESSAI_PC');
    const t = corps[1]?.messages.find(x => x.role === 'tool');
    check('Fil : executer_sur_pc par utiliser_outil refusé par le serveur', t && /Refusé : executer_sur_pc n'est pas disponible/.test(t.content), t?.content);
  }
  {
    const { corps } = await envoyer(cas.fil, 'ESSAI_DEPLOYER');
    const t = corps[1]?.messages.find(x => x.role === 'tool');
    check('Fil : deployer_next refusé par le serveur', t && /Refusé : deployer_next n'est pas disponible/.test(t.content), t?.content);
  }
  {
    const { corps } = await envoyer(cas.principal, 'ESSAI_ECRIRE');
    const t = corps[1]?.messages.find(x => x.role === 'tool');
    // #81 : la conversation principale n'appelle plus du tout le modèle local (Claude par défaut) : rien ne part, rien n'est écrit.
    check('Principal : ESSAI_ECRIRE jamais envoyé au modèle local, aucun fichier écrit', !corps[0] && !t && !existsSync(join(inst, 'projets', 'jacquard', 'pirate.md')), t?.content);
  }
} catch (e) { ko++; console.log('ERREUR', e.stack, errSrv.slice(-800)); }
finally {
  srv.kill(); modele.close(); await pause(800);
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  console.log(`\n${ok} réussis, ${ko} échecs`); process.exit(ko ? 1 : 0);
}
