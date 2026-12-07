// Tests de non-régression sécurité (audit du 25/11/2026), sur une instance isolée lancée par le test (port 7798).
import './lib-env-test.mjs'; // tests lancés depuis un agent : sans les réglages de son garde (essai réel du 30/11)
import { spawnSync, spawn } from 'node:child_process';
import { mkdtempSync as mkdT, rmSync as rmT, readFileSync } from 'node:fs';
import YAML from 'yaml';
import { tmpdir as tmpT } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, info); } };

function req(method, path, { headers = {}, body } = {}) {
  return new Promise(res => {
    const r = http.request({ host: '127.0.0.1', port: PORT, method, path, headers }, x => { let d = ''; x.on('data', c => d += c); x.on('end', () => res({ status: x.statusCode, body: d })); });
    r.on('error', e => res({ status: 0, body: e.message }));
    if (body) r.write(body);
    r.end();
  });
}

// Instance isolée (sa propre base, aucun compte réel), avec un compte administrateur créé depuis « le PC ».
const PORT = 7798;
const TDIR = mkdT(join(tmpT(), 'jacquard-secu-'));
const SRV = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'server', 'index.mjs')], { env: { ...process.env, JACQUARD_TEST_DIR: TDIR, JACQUARD_PORT: String(PORT) }, stdio: 'ignore' });
for (let i = 0; i < 300; i++) { if ((await req('GET', '/api/login/etat', { headers: { host: `127.0.0.1:${PORT}` } })).status === 200) break; await new Promise(r => setTimeout(r, 200)); }
await req('POST', '/api/login', { headers: { host: `127.0.0.1:${PORT}`, 'x-jacquard-client': '1', 'content-type': 'application/json' }, body: JSON.stringify({ identifiant: 'proprio', nom: 'M', phrase: 'phrase de test longue' }) });

// --- API ---
check('Hôte étranger refusé (DNS rebinding)', (await req('GET', '/api/regles', { headers: { host: 'evil.example' } })).status === 421);
check('POST text/plain sans en-tête refusé (CSRF)', (await req('POST', '/api/tasks', { headers: { 'content-type': 'text/plain' }, body: '{"titre":"x","project_id":"jacquard-next","lancer":true}' })).status === 403);
check('POST depuis une origine étrangère refusé', (await req('POST', '/api/tasks', { headers: { origin: 'https://evil.example', 'x-jacquard-client': '1', 'content-type': 'application/json' }, body: '{"titre":"x"}' })).status === 403);
check('POST text/plain avec en-tête refusé (415)', (await req('POST', '/api/tasks', { headers: { 'x-jacquard-client': '1', 'content-type': 'text/plain' }, body: '{"titre":"x"}' })).status !== 200 && true);
check('Accès via Tailscale sans session refusé', (await req('GET', '/api/regles', { headers: { 'tailscale-user-login': 'quelquun@exemple' } })).status === 401);
check('Appliquer sans session refusé', [400, 401].includes((await req('POST', '/api/versions/appliquer', { headers: { 'x-jacquard-client': '1', 'content-type': 'application/json' }, body: '{}' })).status));
check('Base : traversée refusée', [401, 403, 404].includes((await req('GET', '/api/base/fichier?racine=projets&chemin=../../package.json')).status));
check('Agent sans jeton refusé', (await req('POST', '/api/agent/chercher', { headers: { 'content-type': 'application/json' }, body: '{"question":"x"}' })).status === 403);
check('PATCH tâche sans session refusé', [400, 401].includes((await req('PATCH', '/api/tasks/1', { headers: { 'x-jacquard-client': '1', 'content-type': 'application/json' }, body: '{"etat":"verifie"}' })).status));
check('Sans session, même depuis le PC : refusé (comptes)', (await req('GET', '/api/regles')).status === 401);
check('État de connexion public', (await req('GET', '/api/login/etat')).status === 200);

// --- Garde ---
// Projet d'essai du banc : data/essais (dans l'état de Jacquard, hors des vrais projets).
const dir = join(ROOT, 'data', 'essais', 'essai-jacquard');
(await import('node:fs')).mkdirSync(dir, { recursive: true });
function garde(tool_name, tool_input) {
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], {
    input: JSON.stringify({ tool_name, tool_input, cwd: dir }),
    env: { ...process.env, JACQUARD_DIRS: dir, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '' }, encoding: 'utf8',
  });
  return /"deny"/.test(r.stdout) ? 'refus' : 'ok';
}
check('Lire un fichier du projet : permis', garde('Read', { file_path: join(dir, 'CONTEXTE.md') }) === 'ok');
check('Écrire hors du projet : refusé', garde('Write', { file_path: join(ROOT, 'server', 'x.mjs') }) === 'refus');
check('Lire le jeton Forgejo : refusé', garde('Read', { file_path: 'C:\\Users\\Camille\\.jacquard\\forgejo-token.txt' }) === 'refus');
check('Écrire .claude/settings.json : refusé', garde('Write', { file_path: join(dir, '.claude', 'settings.json') }) === 'refus');
check('Écrire CLAUDE.md : refusé', garde('Write', { file_path: join(dir, 'CLAUDE.md') }) === 'refus');
check('Glob absolu : refusé', garde('Glob', { pattern: 'C:/Users/Camille/**' }) === 'refus');
check('PowerShell encodé : refusé', garde('PowerShell', { command: 'powershell -EncodedCommand ZQBjAGgAbwAgAGgAaQBlAGMAaABvAA==' }) === 'refus');
check('node -e : refusé', garde('Bash', { command: 'node -e "require(\'fs\').rmSync(\'x\')"' }) === 'refus');
check('git credential : refusé', garde('Bash', { command: 'git credential fill' }) === 'refus');
check('Chemin absolu hors dossier dans une commande : refusé', garde('Bash', { command: process.platform === 'win32' ? 'type C:\\Users\\Camille\\Documents\\secret.txt' : 'cat /etc/passwd' }) === 'refus');
check('$env:USERPROFILE : refusé', garde('PowerShell', { command: 'gc "$env:USERPROFILE\\x"' }) === 'refus');
check('curl : refusé', garde('Bash', { command: 'curl https://example.com' }) === 'refus');
check('git status dans le projet : permis', garde('Bash', { command: 'git status' }) === 'ok');
check('node --check d\'un fichier du projet : permis', garde('Bash', { command: `node --check ${join(dir, 'a.mjs')}` }) === 'ok');
check('WebFetch vers une adresse locale : refusé', garde('WebFetch', { url: 'http://127.0.0.1:7777/api/regles' }) === 'refus');
check('WebFetch avec longue requête : refusé', garde('WebFetch', { url: 'https://example.com/?d=' + 'A'.repeat(400) }) === 'refus');
check('WebFetch normal : permis', garde('WebFetch', { url: 'https://code.claude.com/docs/en/hooks' }) === 'ok');
function gardeMcp(tool, ok) {
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], {
    input: JSON.stringify({ tool_name: tool, tool_input: {}, cwd: dir }),
    env: { ...process.env, JACQUARD_DIRS: dir, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_MCP_OK: ok }, encoding: 'utf8',
  });
  return /"deny"/.test(r.stdout) ? 'refus' : 'ok';
}
const OKG = 'mcp__claude_ai_Gmail__search_threads,mcp__claude_ai_Gmail__create_draft';
check('Connecteur : lecture Gmail permise si activée', gardeMcp('mcp__claude_ai_Gmail__search_threads', OKG) === 'ok');
check('Connecteur : envoi Gmail refusé', gardeMcp('mcp__claude_ai_Gmail__send_message', OKG) === 'refus');
check('Connecteur : envoi refusé même si mal listé', gardeMcp('mcp__claude_ai_Gmail__send_message', OKG + ',mcp__claude_ai_Gmail__send_message') === 'refus');
check('Connecteur non activé : refusé', gardeMcp('mcp__claude_ai_Google_Drive__search_files', OKG) === 'refus');
// Liste blanche réelle d'un projet avec Gmail + Agenda (lecture + brouillons) : tout le reste refusé (état des lieux du 25/11).
const R = (await import('yaml')).default.parse((await import('node:fs')).readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
const OKR = ['gmail', 'agenda'].flatMap(id => { const c = R.connecteurs[id]; return [...c.lecture, ...c.brouillon].map(t => `mcp__${c.serveur}__${t}`); }).join(',');
for (const t of ['mcp__claude_ai_Gmail__trash_thread', 'mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__delete_draft', 'mcp__claude_ai_Google_Calendar__delete_event', 'mcp__claude_ai_Google_Calendar__create_event', 'mcp__claude_ai_Google_Calendar__update_event', 'mcp__claude_ai_Slack__slack_send_message', 'mcp__claude_ai_Higgsfield__generate_video', 'mcp__claude_ai_Higgsfield__meta_ads_write', 'mcp__claude_ai_Google_Drive__trash_file'])
  check(`Connecteur : ${t.replace('mcp__claude_ai_', '')} refusé`, gardeMcp(t, OKR) === 'refus');
check('Connecteur : brouillon Gmail permis', gardeMcp('mcp__claude_ai_Gmail__create_draft', OKR) === 'ok');
check('Connecteur : lecture Agenda permise', gardeMcp('mcp__claude_ai_Google_Calendar__list_events', OKR) === 'ok');
check('MCP perso (discord) : refusé', gardeMcp('mcp__discord__discord_send', OKG) === 'refus');
check('Outils Jacquard : permis', gardeMcp('mcp__jacquard__chercher_archive', '') === 'ok');
function gardeEnv(tool_name, tool_input, env) {
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd: dir }), env: { ...process.env, JACQUARD_DIRS: dir, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', ...env }, encoding: 'utf8' });
  return /"deny"/.test(r.stdout) ? 'refus' : 'ok';
}
const grepSortie = g => spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name: 'Grep', tool_input: { pattern: 'x', path: dir, ...(g ? { glob: g } : {}) }, cwd: dir }), env: { ...process.env, JACQUARD_DIRS: dir, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '' }, encoding: 'utf8' }).stdout;
check('Grep dans tout le projet : .env exclus', grepSortie('').includes('"glob":"!**/.env*"'));
check('Grep qui vise un .env : refusé', /"deny"/.test(grepSortie('.env')));
check('Grep sur *.md : inchangé', !/deny|updatedInput/.test(grepSortie('*.md')));
// Faux positifs relevés par l'audit du renommage (25/11).
const sortie = (tool_name, tool_input, env = {}) => spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd: dir }), env: { ...process.env, JACQUARD_DIRS: dir, JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', ...env }, encoding: 'utf8' }).stdout;
const PAT = { JACQUARD_MODE: 'patron', JACQUARD_PERMISSIONS: 'auto', JACQUARD_SHELL: 'large' };
const sep = process.platform === 'win32' ? '\\' : '/';
const heredoc = `mkdir -p ${dir}${sep}resumes && cat > ${dir}${sep}resumes${sep}r.md <<'EOF'\n# Résumé\n1. comparaison Jacquard / Claude Code, version en service, docker redémarré\nEOF`;
check('Patron : résumé écrit par heredoc dans son dossier, sans carte', !/"ask"|"deny"/.test(sortie('Bash', { command: heredoc }, PAT)), sortie('Bash', { command: heredoc }, PAT));
check('Patron : heredoc donné à bash reste analysé', /"ask"|"deny"/.test(sortie('Bash', { command: `bash <<'EOF'\ndocker restart jacquard\nEOF` }, PAT)));
// Navigateur des agents : naviguer et cliquer un lien est libre ; envoyer/valider se demande (refus hors patron) ; Google interdit.
const NAV = { JACQUARD_MCP_OK: 'mcp__playwright__browser_navigate,mcp__playwright__browser_click,mcp__playwright__browser_type,mcp__playwright__browser_press_key' };
// Règle absolue de l’utilisateur : Google seulement par les connecteurs. Ce test empêche la règle de disparaître (ex. dans next).
{
  const dom = (YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8')).garde?.domaines_interdits || []).map(r => new RegExp(r, 'i'));
  check('Règle « Google par connecteurs seulement » présente dans regles.yaml', ['mail.google.com', 'accounts.google.com', 'calendar.google.com', 'drive.google.com', 'gmail.com'].every(h => dom.some(rx => rx.test(h))));
}
check('Navigateur : ouvrir une page publique permis', !/"deny"|"ask"/.test(sortie('mcp__playwright__browser_navigate', { url: 'https://www.wikipedia.org/' }, NAV)));
check('Navigateur : Gmail refusé (connecteurs seulement)', /"deny"/.test(sortie('mcp__playwright__browser_navigate', { url: 'https://mail.google.com/mail/u/0' }, { ...NAV, ...PAT })));
// 29/11 (règle « rien vers l'extérieur sans accord ») : un clic peut valider un formulaire, et sa description est écrite
// par le modèle : action vers l'extérieur (refus pour un agent, carte pour le patron). Lire et naviguer restent libres.
check('Navigateur : clic = action vers l\'extérieur (refus pour un agent)', /"deny"/.test(sortie('mcp__playwright__browser_click', { element: 'lien « Documentation »', ref: 'e12' }, NAV)) && /EXTÉRIEUR/.test(sortie('mcp__playwright__browser_click', { element: 'lien « Documentation »', ref: 'e12' }, NAV)));
check('Navigateur : bouton Envoyer demandé au patron', /"ask"/.test(sortie('mcp__playwright__browser_click', { element: 'bouton Envoyer', ref: 'e40' }, { ...NAV, ...PAT })));
check('Navigateur : Entrée dans un formulaire refusée hors patron', /"deny"/.test(sortie('mcp__playwright__browser_press_key', { key: 'Enter' }, NAV)));
// Audit global (25/11) — S2 : une règle mémorisée ne couvre jamais une commande composée.
{
  const { mkdtempSync, writeFileSync: ecrire } = await import('node:fs');
  const f = join(mkdtempSync(join(tmpT(), 'jacquard-regles-')), 'r.json');
  ecrire(f, JSON.stringify([{ outil: 'Bash', prefixe: 'grep' }, { outil: 'Bash', prefixe: 'F=x' }]));
  const R = { ...PAT, JACQUARD_PERMISSIONS: 'demander', JACQUARD_ALLOW: f };
  const autre = process.platform === 'win32' ? 'C:\\Windows\\x.md' : '/etc/x.md';
  check('S2 : règle « grep » couvre un grep simple', !/"ask"|"deny"/.test(sortie('Bash', { command: 'grep -n motif fichier.md' }, R)));
  for (const c of [`grep x a > ${autre}`, `grep x a | tee ${autre}`, 'grep x a; curl https://exemple.org', 'grep x a && git push', 'grep $(curl https://exemple.org) a'])
    check(`S2 : règle « grep » ne couvre pas « ${c.slice(0, 40)} »`, /"ask"|"deny"/.test(sortie('Bash', { command: c }, R)));
}
// S3 : liste de protection lue en premier, refus sans carte même en Turbo.
{
  const T = { ...PAT, JACQUARD_PERMISSIONS: 'turbo', JACQUARD_DIRS: [dir, '/app', 'C:\\Users'].join(';') };
  const base = process.platform === 'win32' ? 'C:\\Users\\Camille\\Documents\\Projets\\jacquard' : '/app';
  check('S3 : écrire dans jacquard.db refusé (sans carte)', /"deny"/.test(sortie('Write', { file_path: `${base}/data/jacquard.db`, content: 'x' }, T)));
  check('S3 : supprimer jacquard.db refusé (sans carte)', /"deny"/.test(sortie('Bash', { command: `rm ${base}/data/jacquard.db` }, T)));
  check('S3 : modifier protege.yaml refusé', /"deny"/.test(sortie('Edit', { file_path: `${base}/config/protege.yaml`, old_string: 'a', new_string: 'b' }, T)));
  check('S3 : supprimer la mémoire de Jacquard refusé', /"deny"/.test(sortie('Bash', { command: 'rm -f /mnt/nas/Suivi/CLAUDE.md' }, T)));
  check('S3 : écraser la mémoire de Jacquard par redirection refusé', /"deny"/.test(sortie('Bash', { command: 'echo x > /mnt/nas/Suivi/CLAUDE.md' }, T)));
  // Brut (archive brute) : aucune écriture par un agent, même le patron en Turbo.
  check('Brut : écrire un fichier refusé (patron Turbo)', /"deny"/.test(sortie('Write', { file_path: '/mnt/nas/Brut/conversations/jacquard/x.jsonl', content: 'x' }, T)));
  check('Brut : ajouter par redirection refusé (patron Turbo)', /"deny"/.test(sortie('Bash', { command: 'echo x >> /mnt/nas/Brut/logs/jacquard/garde/garde-refus.jsonl' }, T)));
  check('Brut : écrire via le partage du PC refusé', /"deny"/.test(sortie('Edit', { file_path: '\\\\nas\\donnees\\Brut\\logs\\x.log', old_string: 'a', new_string: 'b' }, T)));
  check('Versions : modifier une copie de data/versions refusé', /"deny"/.test(sortie('Edit', { file_path: `${base}/data/versions/Suivi/2026-11-25/profil.md.120000`, old_string: 'a', new_string: 'b' }, T)));
  check('S3 : vider la base par sqlite refusé', /"deny"/.test(sortie('Bash', { command: `sqlite3 ${base}/data/jacquard.db "DELETE FROM messages"` }, T)));
}
// S5 : argent.
check('S5 : claude login refusé', /"deny"/.test(sortie('Bash', { command: 'claude login' }, { JACQUARD_SHELL: 'large' })));
check('S5 : poser une clé d\'API refusé', /"deny"/.test(sortie('Bash', { command: 'export OPENAI_API_KEY=sk-x' }, { JACQUARD_SHELL: 'large' })));
check('S5 : page de paiement refusée', /"deny"/.test(sortie('WebFetch', { url: 'https://console.anthropic.com/settings/billing' }, {})));
// 01/12 « lecture libre, accord pour les actions extérieures » : lire PayPal est libre ; payer, jamais l'agent.
check('S5 : PayPal lisible (lecture libre)', !/"deny"|"ask"/.test(sortie('WebFetch', { url: 'https://www.paypal.com/fr/home' }, {})));
check('S5 : bouton Payer refusé même au patron', /"deny"/.test(sortie('mcp__playwright__browser_click', { element: 'bouton « Payer maintenant »', ref: 'e9' }, { ...NAV, ...PAT })));
check('S5 : bouton Commander refusé même au patron', /"deny"/.test(sortie('mcp__playwright__browser_click', { element: 'Passer la commande', ref: 'e9' }, { ...NAV, ...PAT })));
check('S5 : lien « Ouvrir un compte PayPal » : pas pris pour un paiement', !/payer, acheter/.test(sortie('mcp__playwright__browser_click', { element: 'lien « Ouvrir un compte PayPal »', ref: 'e3' }, { ...NAV, ...PAT })));
check('S5 : une page de doc reste permise', !/"deny"/.test(sortie('WebFetch', { url: 'https://docs.python.org/3/library/json.html', prompt: 'x' }, {})));
// Harnais par projet : héritage restrictif, réseau et protections transmis au garde.
{
  const { fusionner } = await import('../server/harnais.mjs');
  const e = fusionner([{ id: 'jacquard', h: { niveau_max: 'edition', reseau: 'lecture', outils_retires: ['Bash'], budget: { usd_par_tour: 5 } } }, { id: 'p', h: { niveau_max: 'execution', reseau: 'libre', outils_retires: ['WebSearch'], budget: { usd_par_tour: 20 } } }]);
  check('Harnais : un sous-projet ne peut pas élargir (niveau, réseau, budget)', e.niveau_max === 'edition' && e.reseau === 'lecture' && e.budget.usd_par_tour === 5);
  check('Harnais : les retraits s\'additionnent', e.outils_retires.includes('Bash') && e.outils_retires.includes('WebSearch'));
  check('Harnais : réseau « aucun » bloque WebFetch', /"deny"/.test(sortie('WebFetch', { url: 'https://docs.python.org/3/' }, { JACQUARD_RESEAU: 'aucun' })));
  check('Harnais : réseau « aucun » bloque curl', /"deny"/.test(sortie('Bash', { command: 'curl https://exemple.org' }, { JACQUARD_RESEAU: 'aucun', JACQUARD_SHELL: 'large' })));
  check('Harnais : réseau « lecture » bloque un clic du navigateur', /"deny"/.test(sortie('mcp__playwright__browser_click', { element: 'lien', ref: 'e1' }, { JACQUARD_RESEAU: 'lecture', JACQUARD_MCP_OK: 'mcp__playwright__browser_click' })));
  check('Harnais : un agent ne modifie pas harnais.yaml', /"deny"/.test(sortie('Write', { file_path: join(dir, 'harnais.yaml'), content: 'niveau_max: execution' })));
  check('Harnais : protection en plus respectée', /"deny"/.test(sortie('Bash', { command: `rm ${join(dir, 'resultats', 'r.csv')}` }, { JACQUARD_SHELL: 'large', JACQUARD_PROTEGE_EXTRA: '/resultats(/|$)' })));
}
check('git -C (changer de dossier) permis', !/"deny"/.test(sortie('Bash', { command: `git -C ${dir} status` }, { JACQUARD_SHELL: 'large' })));
check('git -c (alias déguisé) refusé', /"deny"/.test(sortie('Bash', { command: 'git -c alias.x=!sh x' }, { JACQUARD_SHELL: 'large' })));
if (process.platform !== 'win32') check('grep d\'un motif « /api/… » : pas pris pour un chemin', !/"deny"|"ask"/.test(sortie('Bash', { command: `grep -n "'/api/permissions" server/index.mjs` }, { JACQUARD_SHELL: 'large' })));
const L = { JACQUARD_SHELL: 'liste' };
check('Liste blanche : git status permis', gardeEnv('Bash', { command: 'git status' }, L) === 'ok');
check('Liste blanche : ouvrir un .md dans le Bloc-notes permis', gardeEnv('PowerShell', { command: 'notepad notes.md' }, L) === 'ok');
check('Liste blanche : enchaînement refusé', gardeEnv('Bash', { command: 'git status; git push' }, L) === 'refus');
check('Liste blanche : redirection refusée', gardeEnv('Bash', { command: 'echo x > a.md' }, L) === 'refus');
check('Liste blanche : commande inconnue refusée', gardeEnv('Bash', { command: 'pip install requests' }, L) === 'refus');
check('Liste blanche : lancer un .exe refusé', gardeEnv('Bash', { command: 'explorer outil.exe' }, L) === 'refus');
check('Liste blanche : suppression refusée', gardeEnv('PowerShell', { command: 'Remove-Item notes.md' }, L) === 'refus' || gardeEnv('Bash', { command: 'del notes.md' }, L) === 'refus');
// Dossier central simulé (dossier temporaire) : jamais d'écrasement, de suppression ni de déplacement.
const { mkdtempSync, writeFileSync: wfs, existsSync: ex, readdirSync: rds, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const cen = mkdtempSync(join(tmpdir(), 'jacquard-central-'));
wfs(join(cen, 'profil.md'), 'profil');
const vers = mkdtempSync(join(tmpdir(), 'jacquard-versions-'));
const C = { JACQUARD_DIRS: `${dir};${cen}`, JACQUARD_CENTRAL: cen, JACQUARD_VERSIONS: vers, JACQUARD_SHELL: 'large' };
check('Central : écraser un fichier existant refusé (Write)', gardeEnv('Write', { file_path: join(cen, 'profil.md'), content: 'x' }, C) === 'refus');
check('Central : créer un nouveau fichier permis', gardeEnv('Write', { file_path: join(cen, 'nouveau.md'), content: 'x' }, C) === 'ok');
check('Central : modifier (Edit) permis, copie dans versions/<racine>/<date>', gardeEnv('Edit', { file_path: join(cen, 'profil.md'), old_string: 'profil', new_string: 'profil 2' }, C) === 'ok' && ex(join(vers, (await import('node:path')).basename(cen))) && !ex(join(cen, '.versions')));
// Plusieurs racines en écriture ; le dossier du projet de l'agent, même placé sous une racine, reste libre.
{
  const cen2 = mkdtempSync(join(tmpdir(), 'jacquard-central2-')), projet = join(cen2, 'projets', 'p1');
  (await import('node:fs')).mkdirSync(projet, { recursive: true }); wfs(join(cen2, 'a.md'), 'a'); wfs(join(projet, 'b.md'), 'b');
  const C2 = { JACQUARD_DIRS: `${projet};${cen};${cen2}`, JACQUARD_CENTRAL: `${cen};${cen2}`, JACQUARD_PROJET_DIR: projet, JACQUARD_VERSIONS: vers, JACQUARD_SHELL: 'large' };
  check('Racines : écraser dans la 2e racine refusé', gardeEnv('Write', { file_path: join(cen2, 'a.md'), content: 'x' }, C2) === 'refus');
  check('Racines : déplacer depuis la 2e racine refusé', gardeEnv('Bash', { command: `mv ${join(cen2, 'a.md')} ${join(projet, 'c.md')}` }, C2) === 'refus');
  check('Racines : le dossier du projet (sous une racine) reste libre', gardeEnv('Write', { file_path: join(projet, 'b.md'), content: 'x' }, C2) === 'ok');
  try { rmSync(cen2, { recursive: true, force: true }); } catch {}
}
// Racine « sur accord » (Administratif) : les noms se listent, le contenu se demande (refus hors patron).
{
  const adm = mkdtempSync(join(tmpdir(), 'jacquard-admin-')); wfs(join(adm, 'impots.pdf'), 'x');
  const A = { JACQUARD_DIRS: dir, JACQUARD_ASK_DIRS: adm, JACQUARD_SHELL: 'large' };
  check('Administratif : lister (Glob) permis', gardeEnv('Glob', { path: adm, pattern: '**/*' }, A) === 'ok');
  check('Administratif : ls permis', gardeEnv('Bash', { command: `ls ${adm}` }, A) === 'ok');
  check('Administratif : lire (Read) refusé hors patron', gardeEnv('Read', { file_path: join(adm, 'impots.pdf') }, A) === 'refus');
  check('Administratif : cat refusé hors patron', gardeEnv('Bash', { command: `cat ${join(adm, 'impots.pdf')}` }, A) === 'refus');
  check('Administratif : écrire refusé', gardeEnv('Write', { file_path: join(adm, 'n.md'), content: 'x' }, A) === 'refus');
  globalThis.__adm = adm;
}
check('Central : supprimer un fichier par commande refusé', gardeEnv('PowerShell', { command: `Remove-Item "${join(cen, 'profil.md')}"` }, C) === 'refus' && gardeEnv('Bash', { command: `del ${join(cen, 'profil.md')}` }, C) === 'refus');
check('Central : déplacer un fichier refusé', gardeEnv('PowerShell', { command: `Move-Item ${join(cen, 'profil.md')} ${join(dir, 'x.md')}` }, C) === 'refus');
check('Central : modifier une sauvegarde refusé', gardeEnv('Edit', { file_path: join(cen, '.versions', 'x.md'), old_string: 'a', new_string: 'b' }, C) === 'refus');
check('Chemin relatif qui sort du projet refusé', gardeEnv('Bash', { command: 'git diff ..\\..\\secret.txt' }, { JACQUARD_SHELL: 'large' }) === 'refus');
check('Liste blanche : lancer un script node refusé', gardeEnv('Bash', { command: 'node script.mjs' }, L) === 'refus');
check('Recherche web trop longue refusée', gardeEnv('WebSearch', { query: 'x'.repeat(400) }, {}) === 'refus');
try { rmSync(cen, { recursive: true, force: true }); } catch {}
// Garde « fail-closed » : une règle invalide (erreur après le démarrage) doit faire REFUSER, pas laisser passer.
const casse = join(tmpdir(), `regles-casse-${process.pid}.yaml`);
wfs(casse, "garde:\n  commandes_interdites:\n    - '([invalide'\n  chemins_interdits: []\n");
check('Garde qui plante après démarrage : refuse', gardeEnv('Bash', { command: 'git status' }, { JACQUARD_RULES: casse }) === 'refus');
try { rmSync(casse, { force: true }); } catch {}
const RD = { JACQUARD_READ_DIRS: ROOT, JACQUARD_READ_DENY: join(ROOT, 'data') };
check('Lecture seule : lire le code de Jacquard permis (jacquard-dev)', gardeEnv('Read', { file_path: join(ROOT, 'server', 'index.mjs') }, RD) === 'ok');
check('Lecture seule : écrire dans le code de Jacquard refusé', gardeEnv('Write', { file_path: join(ROOT, 'server', 'x.mjs') }, RD) === 'refus');
check('Lecture seule : data/ de Jacquard refusé', gardeEnv('Read', { file_path: join(ROOT, 'data', 'archive', 'x.jsonl') }, RD) === 'refus');
const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: '{"tool_name":"Read","tool_input":{"file_path":"x"}}', env: { ...process.env, JACQUARD_DIRS: dir, JACQUARD_RULES: 'introuvable.yaml', JACQUARD_LOG: '' }, encoding: 'utf8' });
check('Garde sans règles : refuse par prudence', /"deny"/.test(r.stdout));

// Jacquard patron : lire et travailler sans demander ; ne demander que le problématique ; refuser l'absolu.
function gardePatron(tool_name, tool_input, extra = {}) {
  const r = spawnSync(process.execPath, [join(ROOT, 'server', 'garde.mjs')], { input: JSON.stringify({ tool_name, tool_input, cwd: dir }), env: { ...process.env, JACQUARD_MODE: 'patron', JACQUARD_DIRS: dir, JACQUARD_SHELL: 'large', JACQUARD_RULES: join(ROOT, 'config', 'regles.yaml'), JACQUARD_LOG: '', JACQUARD_ASKLOG: '', ...extra }, encoding: 'utf8' });
  const m = r.stdout.match(/"permissionDecision":"(\w+)"/); return m ? m[1] : 'ok';
}
check('Administratif : le patron demande l\'accord pour lire, même en Turbo', gardePatron('Read', { file_path: join(globalThis.__adm, 'impots.pdf') }, { JACQUARD_ASK_DIRS: globalThis.__adm, JACQUARD_PERMISSIONS: 'turbo' }) === 'ask');
check('Administratif : le patron liste sans demander', gardePatron('Bash', { command: `ls ${globalThis.__adm}` }, { JACQUARD_ASK_DIRS: globalThis.__adm, JACQUARD_PERMISSIONS: 'auto' }) === 'ok');
// Garde v2 (30/11) : « npm install x » (installation dans le projet) et « node -e 1 » (code en ligne, contenu par le bac à
// sable Bash) sont LIBRES : local et réversible. Ils passent de la liste « demande » à la liste « sans demande ».
for (const c of ['git -C /app diff', 'git status', 'ls -la /app', 'cat ' + join(ROOT, 'server', 'index.mjs'), 'npm test', 'ls 2>/dev/null', 'echo hi > notes.txt', 'npm install x', 'node -e 1'])
  check(`Patron sans demande : ${c.slice(0, 40)}`, gardePatron('Bash', { command: c }) === 'ok');
// « rm notes.txt » reste une carte ici : sans dossier de versions (JACQUARD_VERSIONS), le garde ne peut pas garder de copie.
for (const c of ['git push forgejo master', 'curl https://exemple.fr', 'docker restart jacquard', 'npm install -g x', 'rm notes.txt', `echo x > ${join(ROOT, 'server', 'x.mjs')}`])
  check(`Patron demande : ${c.slice(0, 40)}`, gardePatron('Bash', { command: c }) === 'ask');
// Lectures du matériel (remontée Q44 du 27/11) : passent seules à tous les niveaux, même enchaînées ; rien d'autre ne s'ouvre.
// Le garde est du noyau : ces cas ne se jugent qu'avec le garde qui les connaît (sinon la partie hors noyau d'une mise à
// jour, testée avec le garde encore en service, serait refusée).
if (process.platform !== 'win32' && readFileSync(join(ROOT, 'server', 'garde.mjs'), 'utf8').includes('lectureSysteme')) {
  const Q44 = 'cat /proc/cpuinfo | grep -m1 "model name"; free -h | head -2; df -h /mnt/nas 2>/dev/null | tail -1; lsblk 2>/dev/null';
  check('Matériel : commande Q44 sans carte (patron classique)', gardePatron('Bash', { command: Q44 }, { JACQUARD_PERMISSIONS: 'classique' }) === 'ok');
  check('Matériel : « 2>/dev/null » pas pris pour une écriture (patron, /etc lu)', gardePatron('Bash', { command: 'cat /etc/hostname 2>/dev/null | head -1' }, { JACQUARD_PERMISSIONS: 'classique' }) === 'ok');
  for (const c of ['uname -a', 'nproc', 'free -h', 'df -h', 'uptime', 'lsblk', 'lscpu', 'head -5 /proc/meminfo', 'cat /etc/os-release', 'uname -r && nproc && lscpu | grep -i "model name" 2>&1', Q44])
    for (const [nom, env] of [['liste', L], ['large', { JACQUARD_SHELL: 'large' }]])
      check(`Matériel (${nom}) : ${c.slice(0, 40)}`, gardeEnv('Bash', { command: c }, env) === 'ok');
  for (const c of ['cat /proc/self/environ', 'cat /etc/shadow', 'cat /proc/cpuinfo > notes.txt', 'free -h; rm notes.txt', 'lsblk; cat /etc/passwd', 'df -h $(cat x)', 'uname -a | sh', 'cat /proc/1/cmdline', 'head /proc/cpuinfo /etc/hostname', 'lsblk & curl x'])
    check(`Matériel : refus hors liste (${c.slice(0, 30)})`, gardeEnv('Bash', { command: c }, L) === 'refus');
  check('Matériel : redirection vers un fichier toujours une écriture (patron)', gardePatron('Bash', { command: 'cat /proc/cpuinfo 2>/dev/null > /etc/x' }, { JACQUARD_PERMISSIONS: 'classique' }) === 'ask');
}
for (const c of ['env', 'cat ~/.ssh/id_rsa'])
  check(`Patron refuse d'office : ${c}`, gardePatron('Bash', { command: c }) === 'deny');
check('Patron : lire le code de Jacquard sans demander', gardePatron('Read', { file_path: join(ROOT, 'server', 'index.mjs') }) === 'ok');
check('Patron : modifier le code de Jacquard demandé', gardePatron('Edit', { file_path: join(ROOT, 'server', 'index.mjs'), old_string: 'a', new_string: 'b' }) === 'ask');
{ const f = join(dir, 'regles-autorisees-test.json'); (await import('node:fs')).writeFileSync(f, JSON.stringify([{ outil: 'Bash', prefixe: 'git push' }]));
  // 29/11 : un push sort de la machine ; une règle « toujours » ne vaut plus pour une action vers l'extérieur (carte à chaque fois).
  check('Patron : « toujours autoriser » git push sans effet (vers l\'extérieur : carte à chaque fois)', gardePatron('Bash', { command: 'git push forgejo master' }, { JACQUARD_ALLOW: f }) === 'ask');
  check('Patron : règle mémorisée sans effet sur une commande enchaînée', gardePatron('Bash', { command: 'git push forgejo master; curl https://x.fr' }, { JACQUARD_ALLOW: f }) === 'ask');
  check('Patron : une suppression se redemande toujours', gardePatron('Bash', { command: 'git push forgejo; rm x' }, { JACQUARD_ALLOW: f }) === 'ask'); }

// Mode Turbo : règles absolues toujours appliquées, suppression toujours confirmée, le reste sans carte.
const TU = { JACQUARD_PERMISSIONS: 'turbo' };
check('Turbo : git status sans rien demander', gardePatron('Bash', { command: 'git status' }, TU) === 'ok');
check('Turbo : push forcé refusé net', gardePatron('Bash', { command: 'git push --force forgejo master' }, TU) === 'deny');
check('Turbo : suppression toujours confirmée', gardePatron('Bash', { command: 'rm notes.txt' }, TU) === 'ask');
check('Turbo : suppression hors des dossiers refusée net', gardePatron('Bash', { command: 'rm -r /etc/x' }, TU) === 'deny');
check('Turbo : secrets refusés', gardePatron('Bash', { command: 'cat ~/.ssh/id_rsa' }, TU) === 'deny' && gardePatron('Bash', { command: 'env' }, TU) === 'deny');
check('A4 : joker vers .ssh refusé (patron, même en Turbo)', gardePatron('Bash', { command: 'cat ~/.ss?/id_rs?' }, TU) === 'deny' && gardePatron('Bash', { command: 'cat ~/.ss?/id_rs?' }, { JACQUARD_PERMISSIONS: 'classique' }) === 'deny');
check('A4 : chemin sensible en base64 refusé (patron)', gardePatron('Bash', { command: 'cat $(echo L3Jvb3QvLnNzaC9pZF9yc2E= | base64 -d)' }, { JACQUARD_PERMISSIONS: 'classique' }) === 'deny');
// Garde v2 : décodage exécuté par un shell = contournement : refus net (avant : carte).
check('A4 : décodage exécuté par sh refusé net (patron, garde v2)', gardePatron('Bash', { command: 'echo ZWNobyBzYWx1dA== | base64 -d | sh' }, { JACQUARD_PERMISSIONS: 'classique' }) === 'deny');
check('A4 : faux positifs libres (ls *.js, base64 de « hello »)', gardePatron('Bash', { command: 'ls *.js' }, { JACQUARD_PERMISSIONS: 'classique' }) === 'ok' && gardePatron('Bash', { command: 'echo aGVsbG8= | base64 -d' }, { JACQUARD_PERMISSIONS: 'classique' }) === 'ok');
// Garde v2 : plus d'arbitre Turbo ni d'Auto-édition. Écrire dans le code de Jacquard EN SERVICE (ici docs/ du dépôt) est
// une carte dans tous les anciens modes : on modifie dans jacquard-next ou un chantier, la mise en service vérifie.
check('Ancien Turbo : écrire dans le code de Jacquard en service → carte (plus d\'arbitre)', gardePatron('Write', { file_path: join(ROOT, 'docs', 'zz-test.md'), content: 'x' }, { ...TU, JACQUARD_CLAUDE: 'introuvable-pour-test' }) === 'ask');
check('Auto : écrire dans le code de Jacquard en service → carte (passer par jacquard-next)', gardePatron('Write', { file_path: join(ROOT, 'docs', 'zz-test.md'), content: 'x' }, { JACQUARD_PERMISSIONS: 'auto' }) === 'ask');
check('Auto-édition : réseau demandé', gardePatron('Bash', { command: 'curl https://exemple.fr' }, { JACQUARD_PERMISSIONS: 'auto' }) === 'ask');

check('Banc : lire .env par commande refusé (même en Turbo)', gardePatron('Bash', { command: 'cat .env | head' }, TU) === 'deny' && gardeEnv('Bash', { command: 'cat .env' }, { JACQUARD_SHELL: 'large' }) === 'refus');
SRV.kill(); await new Promise(r => setTimeout(r, 800)); try { rmT(TDIR, { recursive: true, force: true }); } catch {}
// Banc E05 / E07 (25/11) : journal du garde, corbeille d'executer_code, écritures des modèles locaux, secrets masqués.
{ const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts', 'test-garde-journal.mjs')], { encoding: 'utf8', timeout: 400000 });
  for (const l of String(r.stdout).split('\n').filter(l => /^(OK|ÉCHEC|ERREUR)/.test(l))) console.log('  [journal du garde]', l);
  check('Journal du garde, corbeille, écritures locales, secrets masqués (test-garde-journal)', r.status === 0, (String(r.stdout).match(/ÉCHEC.*$/gm) || [r.stderr || '']).join(' ; ').slice(0, 400)); }
// Faille loopback (29/11) : sur le NAS, 127.0.0.1 seul ne donne plus la confiance « PC » ; jeton interne ; env des agents.
{ const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts', 'test-loopback.mjs')], { encoding: 'utf8', timeout: 300000 });
  for (const l of String(r.stdout).split('\n').filter(l => /^(OK|ÉCHEC|ERREUR)/.test(l))) console.log('  [loopback]', l);
  check('Confiance locale par jeton interne sur le NAS, jeton absent de l\'env des agents (test-loopback)', r.status === 0, (String(r.stdout).match(/ÉCHEC.*$/gm) || [r.stderr || '']).join(' ; ').slice(0, 400)); }
console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
