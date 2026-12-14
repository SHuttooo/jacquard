// Préfixe de prompt stable (lot 2, 29/11) : ce qui est envoyé en tête de chaque appel (définitions des outils, puis prompt
// système) doit être IDENTIQUE d'un tour à l'autre pour rester en cache. Vérifié par rôle, après des changements d'état
// (nouveau projet, messages, mémoire, CONTEXTE.md, heure), et mesure du préfixe avant (mode compact) / après (différé).
// Aussi : index des instructions du dépôt (AGENTS.md / CLAUDE.md / GEMINI.md) dans le bloc de session, lecture à la demande.
//   node --no-warnings scripts/test-prefixe-stable.mjs
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import YAML from 'yaml';
import { openDb } from '../server/db.mjs';
import { createContexte } from '../server/contexte.mjs';
import { outilsDuRole } from './mesure-socle.mjs';
import { trouverInstructions, lireInstructions } from '../server/instructions-projet.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 300)); } };
const h = s => createHash('sha256').update(s).digest('hex').slice(0, 12);
const tok = c => Math.round(c / 3.5);

const dir = mkdtempSync(join(tmpdir(), 'jacquard-prefixe-'));
try {
  const regles = YAML.parse(readFileSync(join(ROOT, 'config', 'regles.yaml'), 'utf8'));
  const db = openDb(join(dir, 'jacquard.db'));
  db.raw.exec(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, identifiant TEXT, nom TEXT, role TEXT, personne TEXT, hash TEXT, racine TEXT, profil TEXT, actif INTEGER, plafond_tokens INTEGER, created_at TEXT)`);
  db.raw.prepare(`INSERT OR IGNORE INTO users(id, identifiant, nom, personne, created_at) VALUES ('proprio', 'proprio', 'L’utilisateur', 'moi', ?)`).run(new Date().toISOString());
  db.raw.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = 'jacquard'`).run();
  const sous = db.createProject({ name: 'Cours M2', parent_id: 'jacquard', niveau: 'edition', owner_id: 'proprio' });
  const code = db.createProject({ name: 'Code', parent_id: 'jacquard', kind: 'code', niveau: 'execution', owner_id: 'proprio' });
  const contexte = createContexte({ root: ROOT, projetsDir: join(dir, 'projets'), db, getRegles: () => regles });
  const cas = [
    { role: 'coordination', projet: 'jacquard', kind: 'coordinateur', niveau: 'execution' },
    { role: 'patron', projet: 'jacquard', kind: 'fil', niveau: 'execution' },
    { role: 'pilote', projet: sous.id, kind: 'coordinateur', niveau: 'edition' },
    { role: 'fil', projet: sous.id, kind: 'fil', niveau: 'edition' },
    { role: 'code', projet: code.id, kind: 'fil', niveau: 'execution' },
  ];
  const sys = c => contexte.systemPrompt({ project_id: c.projet, niveau: c.niveau, incognito: false, threadKind: c.kind });
  const avant = {}, outils = {}, outilsCompact = {};
  for (const c of cas) {
    avant[c.role] = sys(c);
    outils[c.role] = JSON.stringify(await outilsDuRole(c.role, { JACQUARD_OUTILS_MODE: 'differe' }));
    outilsCompact[c.role] = JSON.stringify(await outilsDuRole(c.role, { JACQUARD_OUTILS_MODE: 'compact' }));
  }
  // Changements d'état entre deux tours.
  db.createProject({ name: 'Nouveau projet', parent_id: 'jacquard', but: 'apparu entre deux tours', owner_id: 'proprio' });
  const t = db.createThread({ project_id: sous.id, title: 'fil' });
  db.addMessage({ thread_id: t.id, role: 'user', author: 'proprio', content: 'un message' });
  const repere = '# Atelier de fichiers et de médias';
  const guide = '# Ce que tu sais faire';
  check('Fil de code : catalogues accessibles à la demande', !avant.code.includes(repere) && !avant.code.includes(guide) &&
    avant.code.includes('chercher_outil') && /mes_capacites|bibliotheque avec capacites/.test(avant.code));
  check('Autres fils : index complets au démarrage', avant.fil.includes(repere) && avant.fil.includes(guide));
  const enfantCode = db.createProject({ name: 'Sous-projet code', parent_id: code.id });
  check('Le fil de code hérite du projet ; son pilote garde le catalogue', !sys({ projet: enfantCode.id, kind: 'fil' }).includes(repere) &&
    sys({ projet: enfantCode.id, kind: 'coordinateur' }).includes(repere));
  for (const p of [sous.id, code.id]) { const d = contexte.projectDir(p); mkdirSync(d, { recursive: true }); writeFileSync(join(d, 'memoire.md'), `mémoire changée ${Date.now()}`); writeFileSync(join(d, 'CONTEXTE.md'), `# Contexte\nchangé ${Date.now()}`); }
  await new Promise(r => setTimeout(r, 1100)); // l'heure change
  const lignes = [];
  for (const c of cas) {
    const s2 = sys(c);
    const o2 = JSON.stringify(await outilsDuRole(c.role, { JACQUARD_OUTILS_MODE: 'differe' }));
    check(`${c.role} : prompt système identique après changements d'état (${h(avant[c.role])})`, s2 === avant[c.role], `${h(avant[c.role])} → ${h(s2)}`);
    check(`${c.role} : définitions des outils identiques (${h(outils[c.role])})`, o2 === outils[c.role]);
    check(`${c.role} : aucune date ni heure dans le prompt système`, !/\b20\d\d-\d\d-\d\d(T|\s)\d\d:\d\d/.test(s2));
    lignes.push({ role: c.role, avant: tok(outilsCompact[c.role].length + s2.length), apres: tok(o2.length + s2.length) });
  }
  console.log('\nPréfixe en cache (outils + système), tokens ≈ car. / 3,5 : état de next (outils compacts) → lot 2 (différés)');
  for (const l of lignes) console.log(`  ${l.role.padEnd(13)} ${String(l.avant).padStart(6)} → ${String(l.apres).padStart(6)}  (-${Math.round(100 - 100 * l.apres / l.avant)} %)`);

  // Instructions du dépôt : index dans le bloc de session, texte à la demande.
  const d = contexte.projectDir(code.id);
  writeFileSync(join(d, 'AGENTS.md'), '# Règles du dépôt\nTests : npm test. ' + 'x'.repeat(5000));
  writeFileSync(join(d, 'CLAUDE.md'), '# Pour Claude\nNe touche pas à dist/.');
  const bloc = contexte.blocSession({ project_id: code.id, niveau: 'execution', incognito: false, threadKind: 'fil' });
  check('Bloc de session : index des instructions (nom, taille, titre), pas leur texte', /# Instructions du dépôt/.test(bloc) && /AGENTS\.md \(\d+ octets : « Règles du dépôt »\)/.test(bloc) && /CLAUDE\.md/.test(bloc) && !bloc.includes('x'.repeat(100)) && /lire_instructions/.test(bloc), bloc.slice(-600));
  const blocCoord = contexte.blocSession({ project_id: 'jacquard', niveau: 'execution', incognito: false, threadKind: 'coordinateur' });
  check('Coordinateur : pas d’index d’instructions (il ne code pas)', !/Instructions du dépôt/.test(blocCoord));
  const l = trouverInstructions([d, d]);
  const r = lireInstructions(l, 'agents.md');
  check('lire_instructions : texte complet à la demande, sans doublon de dossier', l.length === 2 && /npm test/.test(r.contenu) && r.contenu.length > 5000);
  check('lire_instructions : fichier absent → erreur claire avec la liste', /présents : AGENTS\.md, CLAUDE\.md/.test(lireInstructions(l, 'GEMINI.md').error || ''));
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
