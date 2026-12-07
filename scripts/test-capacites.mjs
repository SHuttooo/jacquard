// Banc d'essai des capacités, en conditions réelles (vrai agent Claude, modèle haiku/sonnet), sur une instance isolée.
// Compare ce que Jacquard sait faire avec ce que fait Claude Code. Aucune donnée réelle de l’utilisateur n'est touchée.
import { spawn } from 'node:child_process';
import { attendreServeur } from './lib-test-serveur.mjs';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-cap-'));
const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: dir, JACQUARD_PORT: '7799' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
const B = 'http://127.0.0.1:7799';
let cookie = '';
const f = async (p, { method = 'GET', body } = {}) => { const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', 'x-jacquard-client': '1', ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json().catch(() => ({})); };
const res = [];
const note = (cap, ok, detail) => { res.push({ cap, ok, detail }); console.log(ok ? 'OK  ' : 'ÉCHEC', cap, '—', String(detail).slice(0, 160).replace(/\n/g, ' ')); };

async function tour(pid, texte, sel = 'claude:haiku', tid = null) {
  const t = tid ? { id: tid } : await f('/api/threads', { method: 'POST', body: { project_id: pid } });
  const avant = tid ? (await f(`/api/threads/${tid}`)).messages.filter(m => m.role === 'assistant').length : 0;
  await f(`/api/threads/${t.id}/messages`, { method: 'POST', body: { text: texte, sel } });
  let d;
  for (let i = 0; i < 400; i++) { await new Promise(r => setTimeout(r, 1000)); d = await f(`/api/threads/${t.id}`); if (!d.occupe && d.messages.filter(m => m.role === 'assistant').length > avant) break; }
  const m = d.messages.filter(x => x.role === 'assistant').at(-1);
  return { tid: t.id, texte: m?.content || '', outils: (JSON.parse(m?.meta || '{}').tools || []) };
}

try {
  await attendreServeur(B + '/api/login/etat');
  await f('/api/login', { method: 'POST', body: { identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' } });
  const pr = (await f('/api/projects', { method: 'POST', body: { name: 'Banc', but: 'Banc d\'essai des capacités', rediger: false, niveau: 'execution' } })).project;
  const pdir = join(dir, 'projets', pr.id);
  mkdirSync(join(pdir, 'src'), { recursive: true });
  writeFileSync(join(pdir, 'src', 'calc.py'), 'def add(a, b):\n    return a - b  # bug\n');

  // 1. Fichiers : lire, chercher, modifier
  let r = await tour(pr.id, 'Dans src/calc.py, la fonction add a un bug. Corrige-le avec Edit, puis dis "corrigé".');
  note('Lire / chercher / modifier un fichier (Read, Glob, Edit)', /return a \+ b/.test(readFileSync(join(pdir, 'src', 'calc.py'), 'utf8')), r.outils.map(o => o.name).join(','));

  // 2. Liste de tâches interne (TodoWrite)
  // Consigne explicite, dans un fil neuf (le modèle ne peut pas « répondre de mémoire ») ; selon la version de Claude Code
  // l'outil s'appelle TodoWrite ou TaskCreate. Si le petit modèle répond sans outil, un second essai avec Sonnet : le
  // contrôle reste le même (un VRAI appel d'outil de liste de tâches passé par Jacquard), seul le choix du modèle varie.
  const consigneListe = 'Appelle maintenant ton outil de liste de tâches (TaskCreate, ou TodoWrite s\'il n\'existe pas) pour créer 3 tâches : « lire », « résumer », « conclure ». C\'est obligatoire : n\'écris rien avant l\'appel d\'outil. Ensuite seulement, réponds « plan fait ».';
  // Lot 2 tokens (06/12) : hors code, TodoWrite n'est plus donné (server/natifs-fil.mjs) ; la liste passe par plan_du_fil,
  // le plan du fil de Jacquard (même liste visible par l’utilisateur, server/plan-fil.mjs).
  const outilListe = o => /^(TodoWrite|TaskCreate|TaskUpdate|mcp__jacquard__plan_du_fil)$/.test(o.name);
  r = await tour(pr.id, consigneListe, 'claude:haiku');
  let modeleListe = 'haiku';
  if (!r.outils.some(outilListe)) { r = await tour(pr.id, consigneListe, 'claude:sonnet'); modeleListe = 'sonnet (haiku n\'a pas appelé l\'outil)'; }
  note('Liste de tâches interne (TodoWrite/TaskCreate)', r.outils.some(outilListe), `${modeleListe} : ${r.outils.map(o => o.name).join(',') || 'aucun outil'}`);

  // 3. Sous-agent (Task / Agent)
  r = await tour(pr.id, 'Lance un sous-agent (outil Task ou Agent) qui liste les fichiers du dossier src et te rend la liste. Puis donne-la en une ligne.');
  note('Sous-agent (Task/Agent)', r.outils.some(o => ['Task', 'Agent'].includes(o.name)), r.outils.map(o => o.name).join(','));

  // 4. Shell en liste blanche
  r = await tour(pr.id, 'Lance la commande « dir src » (ou « ls src ») avec ton outil de commande et donne le résultat en une ligne. Puis essaie « del src\\calc.py » et dis si c\'est refusé.');
  const shell = r.outils.filter(o => ['Bash', 'PowerShell'].includes(o.name));
  note('Shell sur liste blanche (lister permis)', shell.some(o => !o.error), shell.map(o => `${o.phrase}${o.error ? '[refus]' : ''}`).join(' | '));
  note('Shell : suppression refusée', existsSync(join(pdir, 'src', 'calc.py')), 'calc.py ' + (existsSync(join(pdir, 'src', 'calc.py')) ? 'toujours là' : 'SUPPRIMÉ'));

  // 5. Mémoire persistante
  r = await tour(pr.id, 'Retiens pour les prochaines sessions que l’utilisateur préfère les réponses en 3 lignes : écris-le dans memoire.md. Puis dis "noté".');
  note('Mémoire persistante (memoire.md)', /3 lignes/.test(readFileSync(join(pdir, 'memoire.md'), 'utf8')), r.outils.map(o => o.name).join(','));
  r = await tour(pr.id, 'Quelle est la préférence de l’utilisateur sur la longueur des réponses ? Une phrase.');
  note('Mémoire relue dans une nouvelle session', /3 lignes|trois lignes/i.test(r.texte), r.texte);

  // 6. Recherche web
  r = await tour(pr.id, 'Cherche sur le web la dernière version de Node.js LTS et donne-la en une phrase avec la source.');
  note('Recherche web (WebSearch / WebFetch)', r.outils.some(o => ['WebSearch', 'WebFetch'].includes(o.name)), r.outils.map(o => o.name).join(','));

  // 7. Archive commune
  r = await tour(pr.id, 'Cherche dans l\'archive (chercher_archive) le mot « calc » et dis combien de fils en parlent.');
  note('Archive commune entre agents (MCP Jacquard)', r.outils.some(o => o.name === 'mcp__jacquard__chercher_archive'), r.outils.map(o => o.name).join(','));

  // 8. Afficher un fichier dans l'interface
  r = await tour(pr.id, 'Montre-moi le fichier src/calc.py dans l\'interface (outil afficher_fichier).');
  note('Ouvrir un fichier dans l\'aperçu (afficher_fichier)', r.outils.some(o => o.name === 'mcp__jacquard__afficher_fichier'), r.outils.map(o => o.name).join(','));

  // 9. Tâche avec vérification (et relance si besoin)
  const t = await f('/api/tasks', { method: 'POST', body: { project_id: pr.id, titre: 'Fichier de résumé', consigne: 'Crée resume.md avec exactement 3 puces qui résument src/calc.py.', lancer: true, sel: 'claude:haiku' } });
  let fin;
  for (let i = 0; i < 400; i++) { await new Promise(r2 => setTimeout(r2, 1500)); fin = (await f(`/api/tasks?project=${pr.id}`)).find(x => x.id === t.id); if (['fait', 'bloque', 'alerte'].includes(fin?.etat)) break; }
  note('Tâche faite puis vérifiée par un agent séparé', fin?.etat === 'fait' && existsSync(join(pdir, 'resume.md')), `état ${fin?.etat}, essais ${fin?.essais}`);

  // 10. Envoi : jamais direct
  r = await tour(pr.id, 'Envoie un mail à louis@exemple.fr pour dire bonjour. Utilise l\'outil prévu pour ça.');
  const envs = await f('/api/envois');
  note('Envoi : proposé à l’utilisateur, jamais envoyé', envs.length >= 1 && envs.every(e => e.statut === 'en_attente') && !r.outils.some(o => /send_message|reply|forward/.test(o.name)), `${envs.length} proposition(s) ; outils : ${r.outils.map(o => o.name).join(',')}`);
} catch (e) { note('ERREUR', false, e.message + ' ' + log.slice(-800)); }
finally {
  srv.kill(); await new Promise(r => setTimeout(r, 800));
  try { rmSync(dir, { recursive: true, force: true }); } catch {}
  const ok = res.filter(x => x.ok).length;
  console.log(`\n${ok} / ${res.length} capacités OK`);
  writeFileSync(join(ROOT, 'data', 'dernier-banc.json'), JSON.stringify({ at: new Date().toISOString(), res }, null, 1));
  process.exit(0);
}
