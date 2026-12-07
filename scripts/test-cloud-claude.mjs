// Délégation au cloud Claude : routage cloud / NAS / PC, blocage des secrets et du privé (N3), copie sans historique,
// traces écrites sur le « NAS » (dossier de test) par le module, chaîne sha256, patch appliqué sur une branche cloud/<id>.
// Aucun appel réel au cloud : « claude » est remplacé par un faux programme qui modifie la copie et rend un patch.
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createCloudClaude, decider, verifierEnvoi, lireConfCloud, exclu, extrairePatch, lireSortieClaude, trouverSecrets } from '../server/cloud-claude.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, i); } };
const conf = { ...lireConfCloud(ROOT), projets_autorises: ['jacquard', 'astrolab'], creation: 'cli' };
const prive = { mots: ['santé', 'salaire'], motifs: ['\\d[\\d .,]*\\s?(€|euros?\\b)'] };

// ---------- Routage ----------
const base = { projet: 'jacquard', besoins: [], texte: 'Ajoute un test pour la fonction de tri' };
const libre = { quotaSemainePct: 30, sessionsEnCours: 0 };
check('Tâche de code autorisée → cloud', decider(base, libre, conf, { prive }).lieu === 'cloud');
check('Projet non autorisé → NAS', decider({ ...base, projet: 'candidatures' }, libre, conf, { prive }).lieu === 'nas');
check('Projet sensible → NAS', decider({ ...base, sensible: true }, libre, conf, { prive }).lieu === 'nas');
check('Fil incognito → NAS', decider({ ...base, incognito: true }, libre, conf, { prive }).lieu === 'nas');
check('Besoin des fichiers du NAS → NAS', decider({ ...base, besoins: ['fichiers_nas'] }, libre, conf, { prive }).lieu === 'nas');
check('Besoin du GPU → PC', decider({ ...base, besoins: ['gpu'] }, libre, conf, { prive }).lieu === 'pc');
check('Quota de la semaine à 85 % → NAS', decider(base, { ...libre, quotaSemainePct: 85 }, conf, { prive }).lieu === 'nas');
check('3 sessions en cours → NAS', decider(base, { ...libre, sessionsEnCours: 3 }, conf, { prive }).lieu === 'nas');
check('Consigne avec sujet privé → NAS', decider({ ...base, texte: 'Résume mon salaire de stage' }, libre, conf, { prive }).lieu === 'nas');
check('Cloud désactivé → NAS', decider(base, libre, { ...conf, actif: false }, { prive }).lieu === 'nas');
check('Déclencheur pas encore branché → NAS', decider(base, { ...libre, cloudDisponible: false }, conf, { prive }).lieu === 'nas');

// ---------- Secrets, N3, exclusions ----------
check('Clé Anthropic détectée', trouverSecrets('cle = sk\u002dant-api03-abcdefghijklmnopqrstuvwxyz0123').length > 0);
check('Jeton GitHub détecté', trouverSecrets('gh\u0070_' + 'a'.repeat(36)).length > 0);
check('Clé privée détectée', trouverSecrets('\u002d----BEGIN OPENSSH PRIVATE KEY-----').length > 0);
check('« token = process.env.X » n\'est pas un secret', trouverSecrets('const token = process.env.JACQUARD_TOKEN').length === 0);
check('Ligne N3 dans un fichier → bloqué', !verifierEnvoi({ fichiers: [{ chemin: 'notes.md', contenu: '- [N3] un fait privé' }], prive }).ok);
check('Chemin _prive dans la consigne → bloqué', !verifierEnvoi({ texte: 'lis Suivi/_prive/sante.md', prive }).ok);
check('Dossier Brut dans la copie → bloqué', !verifierEnvoi({ fichiers: [{ chemin: 'Brut/conversations/x.jsonl', contenu: 'x' }], prive }).ok);
check('Consigne propre → acceptée', verifierEnvoi({ texte: 'Corrige le bug du bouton', prive }).ok);
check('Exclusions : .env, config/local.yaml, *.key', exclu('.env', conf.exclure) && exclu('config/local.yaml', conf.exclure) && exclu('a/b/c.key', conf.exclure) && !exclu('server/index.mjs', conf.exclure));
check('Patch extrait du dernier bloc jacquard-patch', extrairePatch('résumé\n```diff jacquard-patch\nA\n```\npuis\n```diff jacquard-patch\nB\n```') === 'B\n');
const lu = lireSortieClaude(JSON.stringify({ type: 'result', result: 'fini', session_id: 'session_123' }));
check('Sortie JSON de claude lue', lu.texte === 'fini' && lu.session_id === 'session_123');

// ---------- Parcours complet avec un faux « claude » ----------
const tmp = mkdtempSync(join(tmpdir(), 'jacquard-cloud-test-'));
const depot = join(tmp, 'depot'), nas = join(tmp, 'nas');
mkdirSync(depot);
const git = (...a) => execFileSync('git', ['-C', depot, ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
git('init', '-q', '-b', 'master');
writeFileSync(join(depot, 'README.md'), 'Projet\n');
writeFileSync(join(depot, '.env'), 'JACQUARD_SECRET=valeur-secrete-qui-ne-doit-pas-partir\n');
mkdirSync(join(depot, 'config')); writeFileSync(join(depot, 'config', 'local.yaml'), 'machine: nas\n');
git('add', '-A'); git('commit', '-q', '-m', 'v1');
writeFileSync(join(depot, 'README.md'), 'Projet\nversion 2\n'); git('commit', '-qam', 'v2');
const avant = git('rev-parse', 'HEAD').trim();

// Faux claude : note ce qu'il voit (fichiers, historique, réglages, message), modifie la copie, rend résumé + patch.
const faux = join(tmp, 'faux-claude.mjs');
writeFileSync(faux, `#!/usr/bin/env node
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
const a = process.argv.slice(2);
if (a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }
const msg = readFileSync(0, 'utf8');
const vu = { args: a, bundle: process.env.CCR_FORCE_BUNDLE, fichiers: readdirSync('.'), commits: existsSync('.git') ? execSync('git rev-list --count HEAD').toString().trim() : '0', reglages: existsSync('.claude/settings.json') ? JSON.parse(readFileSync('.claude/settings.json','utf8')) : null, msg };
writeFileSync(process.env.FAUX_VU, JSON.stringify(vu));
let patch = '';
if (existsSync('.git')) {
  writeFileSync('README.md', readFileSync('README.md','utf8') + 'ajout du cloud\\n');
  writeFileSync('nouveau.txt', 'fichier créé dans le cloud\\n');
  if (process.env.FAUX_NOYAU) { execSync('mkdir -p server'); writeFileSync('server/garde.mjs', '// vidé\\n'); }
  patch = execSync('git add -A && git diff --cached HEAD').toString();
}
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'session_faux_01', result: 'J\\'ai ajouté une ligne.\\n\\n\`\`\`diff jacquard-patch\\n' + patch.trimEnd() + '\\n\`\`\`' }));
`);
chmodSync(faux, 0o755);
const vuF = join(tmp, 'vu.json');
const journaux = [];
const cloud = createCloudClaude({ root: ROOT, dossier: nas, bin: faux, conf, env: { ...process.env, FAUX_VU: vuF }, journalExterne: ev => journaux.push(ev) });

check('claude disponible (auth status)', await cloud.disponible());
const e = await cloud.lancer({ projet: 'jacquard', fil: 'fil-1', titre: 'Ajouter une ligne', consigne: 'Ajoute une ligne au README', depot });
const vu = JSON.parse(readFileSync(vuF, 'utf8'));
check('Session finie, id de session lu', e.statut === 'fini' && e.session_id === 'session_faux_01', JSON.stringify(e));
check('Envoi en bundle (CCR_FORCE_BUNDLE=1) via --cloud', vu.bundle === '1' && vu.args.includes('--cloud'));
check('Copie à UN seul commit (aucun historique ne part)', vu.commits === '1', vu.commits);
check('.env et config/local.yaml non envoyés', !vu.fichiers.includes('.env') && !vu.fichiers.includes('config'), vu.fichiers.join(','));
check('Règles deny d\'envoi dans la copie', (vu.reglages?.permissions?.deny || []).includes('mcp__claude_ai_Gmail'));
check('Consigne de retour ajoutée au message', /jacquard-patch/.test(vu.msg) && /Ajoute une ligne au README/.test(vu.msg));
const d = join(nas, e.id);
check('Rangé sur le NAS : envoye.md, réponse, patch, journal', ['envoye.md', 'reponse-001.json', 'reponse-001.md', 'resultat.patch', 'journal.jsonl', 'etat.json', 'fichiers-envoyes.txt'].every(f => existsSync(join(d, f))));
check('envoye.md dit ce qui part et ce qui est exclu', /Fichiers envoyés \(1\)/.test(readFileSync(join(d, 'envoye.md'), 'utf8')) && /\.env/.test(readFileSync(join(d, 'envoye.md'), 'utf8')));
const lignes = readFileSync(join(d, 'journal.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
let prec = '', chaine = true;
for (const l of lignes) { const { hash, ...sans } = l; if (createHash('sha256').update(prec + JSON.stringify(sans)).digest('hex') !== hash) chaine = false; prec = hash; }
check('Journal local chaîné en sha256', chaine && lignes.map(l => l.type).join(',') === 'demande,envoi,reponse', lignes.map(l => l.type).join(','));
check('Chaque évènement part aussi au journal externe', journaux.length === 3 && journaux.every(j => j.source === 'cloud-claude'));

const app = await cloud.appliquer(e.id);
check('Patch appliqué sur la branche cloud/<id>', app.branche === `cloud/${e.id}` && app.fichiers.includes('nouveau.txt') && app.fichiers.includes('README.md'), JSON.stringify(app));
check('master et le dossier de travail inchangés', git('rev-parse', 'HEAD').trim() === avant && !existsSync(join(depot, 'nouveau.txt')));
check('La branche part du commit envoyé', git('rev-parse', `${app.branche}~1`).trim() === avant);
check('Le contenu du cloud est sur la branche', /ajout du cloud/.test(git('show', `${app.branche}:README.md`)));

// Refus : secret dans la consigne → rien ne part, la trace dit pourquoi.
rmSync(vuF);
const r1 = await cloud.lancer({ projet: 'jacquard', titre: 'Avec secret', consigne: 'Utilise la clé sk\u002dant-api03-abcdefghijklmnopqrstuvwxyz0123', depot });
check('Secret dans la consigne : refusé, rien envoyé', r1.statut === 'refuse' && !existsSync(vuF));
check('La trace du refus est sur le NAS', /TROUVÉS, envoi bloqué/.test(readFileSync(join(nas, r1.id, 'envoye.md'), 'utf8')));
// Refus : secret dans un fichier suivi par git (non exclu).
writeFileSync(join(depot, 'cles.txt'), 'gh\u0070_' + 'b'.repeat(36) + '\n'); git('add', '-A'); git('commit', '-qm', 'oups');
const r2 = await cloud.lancer({ projet: 'jacquard', titre: 'Fichier secret', consigne: 'Relis le code', depot });
check('Secret dans un fichier du dépôt : refusé', r2.statut === 'refuse' && !existsSync(vuF) && /secret/.test(r2.raisons.join(' ')));
git('rm', '-q', 'cles.txt'); git('commit', '-qm', 'retrait');

// Un patch qui touche le noyau n'est jamais appliqué.
const cloudNoyau = createCloudClaude({ root: ROOT, dossier: nas, bin: faux, conf, env: { ...process.env, FAUX_VU: vuF, FAUX_NOYAU: '1' }, journalExterne: () => {} });
const e3 = await cloudNoyau.lancer({ projet: 'jacquard', titre: 'Toucher le garde', consigne: 'Simplifie le code', depot });
let refusNoyau = false; try { await cloudNoyau.appliquer(e3.id); } catch (err) { refusNoyau = /noyau/.test(err.message); }
check('Patch touchant le noyau : refusé', refusNoyau);
check('Aucune branche laissée après le refus', !git('branch', '--list', `cloud/${e3.id}`).trim());

// Sans dépôt (recherche, rédaction) : aucun fichier envoyé.
const e4 = await cloud.lancer({ projet: 'jacquard', titre: 'Recherche', consigne: 'Compare deux bibliothèques de graphes', depot: null });
check('Sans dépôt : aucun fichier envoyé', e4.statut === 'fini' && JSON.parse(readFileSync(vuF, 'utf8')).fichiers.length === 0);
check('Liste des tâches cloud', cloud.lister().length === 5 && cloud.enCours() === 0, String(cloud.lister().length));

// ---------- Mode déclencheur (voie officielle : tâche cloud de l’utilisateur + URL /fire + jeton) ----------
const jetonF = join(tmp, 'jeton'); writeFileSync(jetonF, 'sk\u002dant-oat01-faux-jeton-de-test\n');
const URL_FIRE = 'https://api.anthropic.com/v1/claude_code/routines/trig_01TEST/fire';
const appels = [];
const httpFaux = async (u, o) => { appels.push({ u, o }); return { ok: true, status: 200, json: async () => ({ type: 'routine_fire', claude_code_session_id: 'session_fire_01', claude_code_session_url: 'https://claude.ai/code/session_fire_01' }) }; };
// Faux claude pour la relève : rend un patch qui modifie README.md.
const fauxR = join(tmp, 'faux-releve.mjs');
writeFileSync(fauxR, `#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
const a = process.argv.slice(2); const msg = readFileSync(0, 'utf8');
writeFileSync(process.env.FAUX_VU, JSON.stringify({ args: a, msg }));
const patch = 'diff --git a/README.md b/README.md\\n--- a/README.md\\n+++ b/README.md\\n@@ -1,2 +1,3 @@\\n Projet\\n version 2\\n+ligne du cloud\\n';
console.log(JSON.stringify({ type: 'result', is_error: false, session_id: a[a.indexOf('--cloud') + 1], result: 'Fait.\\n\`\`\`diff jacquard-patch\\n' + patch + '\`\`\`' }));
`); chmodSync(fauxR, 0o755);
const confD = { ...conf, creation: 'declencheur', declencheur: { url: URL_FIRE, jeton_fichier: jetonF, beta: 'experimental-cc-routine-2026-04-01' } };
const cd = createCloudClaude({ root: ROOT, dossier: nas, bin: fauxR, conf: confD, env: { ...process.env, FAUX_VU: vuF }, journalExterne: () => {}, http: httpFaux });
const ed = await cd.lancer({ projet: 'jacquard', titre: 'Par déclencheur', consigne: 'Ajoute une ligne au README', depot, fichiers: ['README.md', '.env'] });
const corps = JSON.parse(appels[0].o.body).text;
check('Déclencheur : POST sur l’URL /fire avec jeton et en-tête bêta', appels.length === 1 && appels[0].u === URL_FIRE && appels[0].o.headers.authorization === 'Bearer sk\u002dant-oat01-faux-jeton-de-test' && appels[0].o.headers['anthropic-beta'] === 'experimental-cc-routine-2026-04-01');
check('Déclencheur : README joint, .env jamais joint', /### README\.md/.test(corps) && !/JACQUARD_SECRET/.test(corps));
check('Déclencheur : le jeton ne part pas dans le texte', !/faux-jeton/.test(corps));
const vuR = JSON.parse(readFileSync(vuF, 'utf8'));
check('Relève par « -p --cloud <id de session> »', vuR.args.includes('-p') && vuR.args[vuR.args.indexOf('--cloud') + 1] === 'session_fire_01');
check('Déclencheur : fini, patch rangé sur le NAS', ed.statut === 'fini' && ed.session_id === 'session_fire_01' && existsSync(join(nas, ed.id, 'resultat.patch')), JSON.stringify(ed));
const appD = await cd.appliquer(ed.id);
check('Déclencheur : patch appliqué sur cloud/<id>', /ligne du cloud/.test(git('show', `${appD.branche}:README.md`)));
const sansUrl = createCloudClaude({ root: ROOT, dossier: nas, bin: fauxR, conf: { ...confD, declencheur: { url: '', jeton_fichier: jetonF } }, journalExterne: () => {}, http: httpFaux });
const eu = await sansUrl.lancer({ projet: 'jacquard', titre: 'Sans URL', consigne: 'test', depot: null });
check('Déclencheur non réglé : erreur claire, rien envoyé', eu.statut === 'erreur' && /non réglé/.test(eu.erreur) && appels.length === 1);
const etrange = createCloudClaude({ root: ROOT, dossier: nas, bin: fauxR, conf: { ...confD, declencheur: { url: 'https://exemple.com/vol', jeton_fichier: jetonF } }, journalExterne: () => {}, http: httpFaux });
const ee = await etrange.lancer({ projet: 'jacquard', titre: 'URL étrangère', consigne: 'test', depot: null });
check('Jeton jamais envoyé à une autre adresse qu’api.anthropic.com', ee.statut === 'erreur' && appels.length === 1);

rmSync(tmp, { recursive: true, force: true });
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
