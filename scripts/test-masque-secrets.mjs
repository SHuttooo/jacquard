// Secrets masqués dans les sorties d'outils (amélioration auto du 30/11) : module, serveur jacquard-fichiers réel (garde
// réel), outils des modèles locaux. Un secret lu n'arrive jamais en clair au modèle ; réécrire un fichier lu masqué remet
// les vraies valeurs (le secret n'est pas détruit).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { masquerSortie, demasquer } from '../server/masque-secrets.mjs';
import { outilsLocaux } from '../server/outils-locaux.mjs';

const root = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 500)); } };

const CLE = 'sk\u002dant-api03-' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
const GH = 'gh\u0070_' + 'abcdefghijklmnopqrstuvwxyz0123456789AB';
const MDP = 'Tr0ub4dor&3-cheval';
const FICHIER = `# config\nANTHROPIC_API_KEY=${CLE}\ntoken_github: ${GH}\npassword: ${MDP}\nport: 7777\n`;

// ---------- Module ----------
const m = masquerSortie(FICHIER);
check('Clé Anthropic, jeton GitHub, mot de passe : masqués', !m.includes(CLE) && !m.includes(GH) && !m.includes(MDP) && (m.match(/\[SECRET:/g) || []).length === 3, m);
check('Le reste est intact (libellés, autres lignes)', /ANTHROPIC_API_KEY=\[SECRET:anthropic:/.test(m) && /password: \[SECRET:mot-de-passe:/.test(m) && m.includes('port: 7777'));
check('Stable : même secret, même marque ; remasquer ne change rien', masquerSortie(FICHIER) === m && masquerSortie(m) === m);
check('Texte sans secret : inchangé', masquerSortie('rien à cacher : code 0') === 'rien à cacher : code 0');
check('Code ordinaire non masqué (password = process.env…)', masquerSortie('const password = process.env.MDP;') === 'const password = process.env.MDP;');
check('demasquer : le fichier lu masqué puis réécrit retrouve ses vraies valeurs', demasquer(m.replace('7777', '8888'), [FICHIER]) === FICHIER.replace('7777', '8888'));
check('demasquer : marque inconnue laissée telle quelle (jamais de valeur inventée)', demasquer('cle=[SECRET:openai:abcdef]', [FICHIER]) === 'cle=[SECRET:openai:abcdef]');
check('demasquer : sans marque, rien ne change', demasquer('x = 1', [FICHIER]) === 'x = 1');

// ---------- Serveur jacquard-fichiers (Gemini / Antigravity, modèles locaux) ----------
const w = mkdtempSync(join(tmpdir(), 'jacquard-masque-'));
writeFileSync(join(w, 'config.txt'), FICHIER);
const env = { ...process.env, JACQUARD_DIRS: w, JACQUARD_TMP_DIR: '', JACQUARD_RULES: join(root, 'config', 'regles.yaml'), JACQUARD_OUTILS: 'Read,Write,Edit,Glob,Grep', JACQUARD_PERMISSIONS: 'classique', JACQUARD_SNAP: '', JACQUARD_MODE: '' };
const p = spawn(process.execPath, [join(root, 'server', 'mcp-fichiers.mjs')], { cwd: w, env });
let buf = ''; const att = new Map();
p.stdout.on('data', x => { buf += x; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); try { const r = JSON.parse(l); att.get(r.id)?.(r); } catch {} } });
let n = 0; const rpc = (method, params) => new Promise(r => { const id = ++n; att.set(id, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const call = async (name, a) => (await rpc('tools/call', { name, arguments: a })).result;
try {
  await rpc('initialize', {});
  let r = await call('lire_fichier', { chemin: 'config.txt' });
  const lu = r.content[0].text;
  check('lire_fichier : aucun secret en clair dans ce que reçoit le modèle', !r.isError && !lu.includes(CLE) && !lu.includes(GH) && !lu.includes(MDP) && lu.includes('[SECRET:anthropic:'), lu);
  r = await call('chercher', { motif: 'token' });
  check('chercher : la ligne trouvée est masquée', !r.isError && !r.content[0].text.includes(GH) && r.content[0].text.includes('[SECRET:github:'), r.content[0].text);
  // L'agent change le port en recopiant le passage tel qu'il l'a lu (avec les marques).
  const ligneMdp = lu.split('\n').find(l => l.includes('password:')).replace(/^\d+\t/, '');
  r = await call('modifier_fichier', { chemin: 'config.txt', ancien: `${ligneMdp}\nport: 7777`, nouveau: `${ligneMdp}\nport: 8888` });
  const apres = readFileSync(join(w, 'config.txt'), 'utf8');
  check('modifier_fichier avec un passage lu masqué : trouvé, vraie valeur gardée', !r.isError && apres.includes(`password: ${MDP}\nport: 8888`) && !apres.includes('[SECRET:'), JSON.stringify(r) + '\n' + apres);
  // Réécriture complète du fichier à partir de la lecture masquée.
  const contenuLu = lu.split('\n').filter(l => /^\d+\t/.test(l)).map(l => l.replace(/^\d+\t/, '')).join('\n').replace('port: 7777', 'port: 9999');
  r = await call('ecrire_fichier', { chemin: 'config.txt', contenu: contenuLu });
  const final = readFileSync(join(w, 'config.txt'), 'utf8');
  check('ecrire_fichier avec le contenu lu masqué : secrets d\'origine remis, pas les marques', !r.isError && final.includes(CLE) && final.includes(GH) && final.includes(MDP) && final.includes('port: 9999') && !final.includes('[SECRET:'), JSON.stringify(r) + '\n' + final);

  // ---------- Outils des modèles locaux (lecture directe) ----------
  writeFileSync(join(w, 'config.txt'), FICHIER);
  const L = outilsLocaux({ dir: w, niveau: 'edition', mode: 'auto', db: null });
  const lu2 = await L.exec('lire_fichier', { chemin: 'config.txt' });
  check('Modèle local : lire_fichier rend le brut (masqué ensuite par le fournisseur local, avant le modèle)', typeof lu2 === 'string' && masquerSortie(lu2) === m);
  await L.exec('ecrire_fichier', { chemin: 'config.txt', contenu: m.replace('7777', '7000') }, { id: 'x' });
  const f2 = readFileSync(join(w, 'config.txt'), 'utf8');
  check('Modèle local : ecrire_fichier avec le contenu masqué remet les vraies valeurs', f2 === FICHIER.replace('7777', '7000'), f2);
  // Le fournisseur local masque bien la sortie de l'outil avant de la donner au modèle.
  const src = readFileSync(join(root, 'server', 'providers', 'openai-local.mjs'), 'utf8');
  check('Fournisseur local : la sortie d\'outil passe par masquerSortie avant le modèle', /out = masquerSortie\(out\)[\s\S]{0,400}role: 'tool'/.test(src));
  const srcMcp = readFileSync(join(root, 'server', 'mcp.mjs'), 'utf8');
  check('Outils MCP de Jacquard (mails, fils, Drive…) : sortie masquée', /txt = masquerSortie\(txt\)/.test(srcMcp));
  const srcR = readFileSync(join(root, 'server', 'runner.mjs'), 'utf8');
  check('Interface, fil et archive : résultat d\'outil masqué (outils natifs de Claude compris)', /ev\.text = masquerSortie\(ev\.text\)/.test(srcR));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally {
  p.kill();
  rmSync(w, { recursive: true, force: true });
  console.log(`\n${ok} réussis, ${ko} échecs`);
  process.exit(ko ? 1 : 0);
}
