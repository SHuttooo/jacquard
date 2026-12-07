#!/usr/bin/env node
// Tests des projets épinglés et des archives de projet (server/projets-epingles.mjs, config/projets-epingles.yaml),
// sur des données SYNTHÉTIQUES dans un dossier temporaire (jamais le vrai Brut ni la vraie base) :
//   - configuration : normalisation, ids refusés, groupes ; le fichier du dépôt est valide
//   - base : projets créés et épinglés dans l'ordre, désépinglage, projet existant ni renommé ni déplacé
//   - paquet projet v1 (format préparé côté cloud) : fiche, fichiers, mémoire rangés dans Brut/projets/<id>/, idempotent,
//     jamais d'écrasement ; conversations importées en claude-ai avec le nom du projet, cartes d'état cachées
//   - vue : conversations d'un projet par ses rattachements, filtre projet exact et groupes
//   - copie de la mémoire Claude Code (PC) ; dossiers en lecture seule (pas de « .. », pas de fichier de clés)
// Usage : node --no-warnings scripts/test-projets-epingles.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.mjs';
import { normaliser, lireConfEpingles, appliquerEpingles, entreeProjet, racinesProjet, listerDossier, listerMd, lireFichier, cheminSous, copierMemoires, dossierClaudeCode, deballerPaquet, lirePaquet } from '../server/projets-epingles.mjs';
import { importer } from '../server/importeurs/moteur.mjs';
import { ecrireZip } from '../server/importeurs/zip.mjs';
import { mettreAJourRecherche } from '../server/recherche-conversations.mjs';
import { listerConversations, lireConversation } from '../server/conversations-vue.mjs';
import { confPrive } from '../server/prive.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const T = mkdtempSync(join(tmpdir(), 'jacquard-epingles-'));
const BRUT = join(T, 'Brut');
let n = 0;
const vrai = (c, m) => { assert.ok(c, m); n++; console.log('✓', m); };
const egal = (a, b, m) => { assert.deepEqual(a, b, m); n++; console.log('✓', m); };
const prive = confPrive(ROOT);

// ---------- Configuration ----------
const vraie = lireConfEpingles(ROOT);
egal(vraie.epingles.map(e => e.id), [], 'config du dépôt : aucun projet épinglé par défaut');
vrai(!entreeProjet(vraie, 'jacquard') && Object.keys(vraie.groupes || {}).length === 0, 'config du dépôt : ni rattachement ni groupe par défaut');
const conf = normaliser({
  epingles: [
    { id: 'astrolab', nom: 'Astrolab', archives: [{ source: 'claude-code', projet: 'Astrolab' }], pc: join(T, 'pc', 'Astrolab'), fichiers: [join(T, 'nas', 'Astrolab')] },
    { id: 'suivi-test', nom: 'Suivi test', archives: [{ source: 'claude-ai', projet: 'Suivi test' }] },
    { id: '../evasion', nom: 'mauvais' },
  ],
  rattachements: [{ id: 'jacquard', archives: [{ source: 'claude-code', projet: 'Projets' }] }, { id: 'astrolab', archives: [] }],
  groupes: { Downloads: 'Accueil', accueil: 'Accueil' },
});
egal(conf.epingles.map(e => e.id), ['astrolab', 'suivi-test'], 'id invalide (« ../evasion ») ignoré');
egal(conf.rattachements.map(e => e.id), ['jacquard'], 'un épinglé n\'est pas repris dans les rattachements');

// ---------- Base ----------
const db = openDb(join(T, 'jacquard.db'));
db.createProject({ id: 'suivi-test', name: 'Nom choisi par l’utilisateur', parent_id: 'jacquard' });
db.createProject({ id: 'ancien', name: 'Ancien épinglé', parent_id: 'jacquard' });
db.raw.prepare(`UPDATE projects SET epingle = 3 WHERE id = 'ancien'`).run();
const ch = appliquerEpingles(db, conf);
vrai(ch.includes('créé : astrolab') && ch.includes('désépinglé : ancien'), `changements : ${ch.join(', ')}`);
egal([db.getProject('astrolab').epingle, db.getProject('suivi-test').epingle, db.getProject('ancien').epingle, db.getProject('astrolab').parent_id], [1, 2, 0, 'jacquard'], 'rangs 1, 2 ; ancien désépinglé ; créé sous Jacquard');
egal(db.getProject('suivi-test').name, 'Nom choisi par l’utilisateur', 'projet existant : nom gardé');
egal(appliquerEpingles(db, conf), [], 'deuxième passage : rien ne change');

// ---------- Paquet projet (format du cloud) ----------
const PQ = join(T, 'paquet');
mkdirSync(join(PQ, 'fichiers', 'uploads'), { recursive: true }); mkdirSync(join(PQ, 'memoire'), { recursive: true });
const uuid = 'proj-0001-uuid';
writeFileSync(join(PQ, 'projet.json'), JSON.stringify({ format: 'jacquard-paquet-projet', version: 1, source: 'claude.ai', id: 'chan_TEST', project_uuid: uuid, nom: 'Suivi test', description: 'projet de test', instructions: '', exporte_le: '2026-11-26T18:00:00Z', epingle: true, nb_conversations: 2, nb_messages: 5 }));
writeFileSync(join(PQ, 'conversations.json'), JSON.stringify([
  { uuid: 'c-coord', name: 'Chat du projet (coordinateur)', created_at: '2026-11-25T10:00:00Z', updated_at: '2026-11-26T10:00:00Z', project_uuid: uuid, chat_messages: [
    { uuid: 'm1', id_origine: 'x1', sender: 'human', author_name: 'L’utilisateur', text: 'Note tout ce que je fais pour le robot balancier', created_at: '2026-11-25T10:00:00Z', kind: null, attachments: [], files: [] },
    { uuid: 'm2', sender: 'assistant', text: '{"etat":"en cours","etapes":3}', created_at: '2026-11-25T10:00:05Z', kind: 'carte-etat', attachments: [], files: [] },
    { uuid: 'm3', sender: 'assistant', author_name: 'Claude', text: 'C\'est noté : **robot balancier**, réglage PID.', created_at: '2026-11-25T10:00:10Z', kind: null, attachments: [], files: [{ file_name: 'schema.png' }] },
  ] },
  { uuid: 'c-fil', name: 'Fil : rangement', created_at: '2026-11-26T09:00:00Z', updated_at: '2026-11-26T09:30:00Z', project_uuid: uuid, chat_messages: [
    { uuid: 'm4', sender: 'human', text: 'Range mes téléchargements', created_at: '2026-11-26T09:00:00Z' },
    { uuid: 'm5', sender: 'assistant', text: 'Voici le plan de rangement.', created_at: '2026-11-26T09:30:00Z' },
  ] },
]));
writeFileSync(join(PQ, 'fichiers', 'plan.md'), '# Plan\n\nÉtape 1');
writeFileSync(join(PQ, 'fichiers', 'uploads', 'photo.bin'), Buffer.from([0, 1, 2, 3]));
writeFileSync(join(PQ, 'memoire', 'profil.md'), '# Profil\n\nUtilisateur, étudiant en robotique.\n\nRendez-vous chez le médecin mardi.\n\nAime le code propre.');
const ZIP = join(T, 'paquet-projet-suivi-test.zip');
const lister = (d, b = '') => readdirSync(d, { withFileTypes: true }).flatMap(x => x.isDirectory() ? lister(join(d, x.name), `${b}${x.name}/`) : [`${b}${x.name}`]);
ecrireZip(ZIP, lister(PQ).map(f => ({ nom: `paquet-projet-suivi-test/${f}`, donnees: readFileSync(join(PQ, f)) })));
vrai(lirePaquet(ZIP)?.fiche.nom === 'Suivi test', 'paquet reconnu dans un zip (sous-dossier racine)');
egal(lirePaquet(join(ROOT, 'test', 'fixtures', 'conversations', 'claude-ai')), null, 'export claude.ai ordinaire : pas un paquet');
const essai = deballerPaquet(ZIP, BRUT, { essai: true });
vrai(essai.fichiers === 2 && essai.memoire === 1 && !existsSync(join(BRUT, 'projets')), 'essai : compté, rien écrit');
const d1 = deballerPaquet(ZIP, BRUT);
egal([d1.id, d1.fichiers, d1.memoire], ['suivi-test', 2, 1], 'paquet déballé dans Brut/projets/suivi-test');
vrai(JSON.parse(readFileSync(join(BRUT, 'projets', 'suivi-test', 'projet.json'), 'utf8')).project_uuid === uuid && existsSync(join(BRUT, 'projets', 'suivi-test', 'fichiers', 'uploads', 'photo.bin')), 'fiche et fichiers (sous-dossiers compris) en place');
const d2 = deballerPaquet(ZIP, BRUT, { maintenant: new Date('2026-11-27T00:00:00Z') });
egal([d2.fichiers, d2.memoire, d2.renommes], [0, 0, 0], 'deuxième import : rien de recopié ni renommé');
writeFileSync(join(BRUT, 'projets', 'suivi-test', 'memoire', 'profil.md'), 'modifié à la main');
const d3 = deballerPaquet(ZIP, BRUT, { maintenant: new Date('2026-11-28T00:00:00Z') });
vrai(d3.renommes >= 1 && readFileSync(join(BRUT, 'projets', 'suivi-test', 'memoire', 'profil.md'), 'utf8') === 'modifié à la main' && existsSync(join(BRUT, 'projets', 'suivi-test', 'memoire', 'profil (2026-11-28).md')), 'fichier différent déjà là : jamais écrasé, nouveau nom daté');
const imp = importer(ZIP, { brut: BRUT, maintenant: new Date('2026-11-26T12:00:00Z') });
egal([imp.source, imp.conversations.nouvelles], ['claude-ai', 2], 'conversations du paquet importées (claude-ai)');

// Claude Code synthétique (Astrolab, Projets, Downloads) pour les rattachements.
const CC = join(T, 'cc');
const session = (dossier, cwd, id, texte) => { mkdirSync(join(CC, dossier), { recursive: true }); writeFileSync(join(CC, dossier, `${id}.jsonl`), [{ type: 'user', sessionId: id, uuid: id + 'u', timestamp: '2026-11-20T10:00:00Z', cwd, message: { role: 'user', content: texte } }, { type: 'assistant', sessionId: id, uuid: id + 'a', timestamp: '2026-11-20T10:00:05Z', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } }].map(x => JSON.stringify(x)).join('\n') + '\n'); };
session('C--Projets-Astrolab', 'C:\\Users\\M\\Documents\\Projets\\Astrolab', '11111111-0000-0000-0000-000000000001', 'Jeu Astrolab : niveau 3');
session('C--Projets-Astrolab-wt', 'C:\\Users\\M\\Documents\\Projets\\Astrolab\\.claude\\worktrees\\brave-x', '11111111-0000-0000-0000-000000000002', 'Astrolab depuis un worktree');
session('C--Projets', 'C:\\Users\\M\\Documents\\Projets', '11111111-0000-0000-0000-000000000003', 'Jacquard : la vue conversations');
session('C--Downloads', 'C:\\Users\\M\\Downloads', '11111111-0000-0000-0000-000000000004', 'Trier les téléchargements');
importer(CC, { brut: BRUT, source: 'claude-code', machine: 'pc' });
const DB = join(T, 'data', 'conversations-recherche.db');
mettreAJourRecherche(BRUT, DB);

// ---------- Vue ----------
const suivi = listerConversations(DB, { rattachements: entreeProjet(conf, 'suivi-test').archives, prive }, new Date('2026-11-26T12:00:00Z'));
egal(suivi.conversations.map(c => c.titre).sort(), ['Chat du projet (coordinateur)', 'Fil : rangement'], 'projet Suivi : ses 2 conversations claude.ai (rattachées par le nom du projet)');
const coord = lireConversation(BRUT, DB, 'claude-ai|c-coord', { prive });
vrai(coord.total === 2 && coord.outils_et_systeme_caches === 1 && coord.messages[1].pieces_jointes?.[0] === 'schema.png', 'carte d\'état (kind) cachée comme un appel d\'outil ; pièce jointe nommée');
const oro = listerConversations(DB, { rattachements: entreeProjet(conf, 'astrolab').archives, prive });
egal(oro.total, 2, 'projet Astrolab : la session du dossier et celle du worktree');
egal(listerConversations(DB, { rattachements: entreeProjet(conf, 'jacquard').archives, prive }).conversations.map(c => c.projet), ['Projets'], 'Projets rattaché au projet jacquard');
egal(listerConversations(DB, { rattachements: [], prive }).total, 0, 'projet sans rattachement : aucune conversation (pas « toutes »)');
const tout = listerConversations(DB, { prive, groupes: conf.groupes });
const acc = tout.projets.find(g => g.nom === 'Accueil');
vrai(acc && acc.projets.includes('Downloads') && tout.projets.some(g => g.nom === 'Suivi test'), 'filtre de la vue : Downloads regroupé sous « Accueil », projet claude.ai présent');
egal(listerConversations(DB, { prive, projet: acc.projets.join('|') }).conversations.map(c => c.projet), ['Downloads'], 'filtre projet exact (groupe Accueil)');
egal(listerConversations(DB, { prive, projet: 'Oro' }).total, 0, 'filtre projet : nom exact (pas de sous-chaîne)');

// ---------- Mémoire Claude Code (PC) ----------
const HOME = join(T, 'home'); const PC = join(T, 'pc', 'Astrolab');
mkdirSync(PC, { recursive: true }); writeFileSync(join(PC, 'CLAUDE.md'), '# Astrolab\n\nRègles du projet.');
const MEM = join(HOME, '.claude', 'projects', dossierClaudeCode(PC), 'memory'); mkdirSync(MEM, { recursive: true });
writeFileSync(join(MEM, 'MEMORY.md'), '- [Niveaux](niveaux.md)'); writeFileSync(join(MEM, 'niveaux.md'), 'Niveau 3 terminé'); writeFileSync(join(MEM, '.env'), 'SECRET=1');
vrai(dossierClaudeCode('C:\\Users\\Camille\\Documents\\Projets\\bot trading') === 'C--Users-Camille-Documents-Projets-bot-trading', 'nom du dossier Claude Code (cas réel « bot trading »)');
const m1 = copierMemoires(BRUT, conf, { home: HOME });
egal(m1.astrolab, { copies: 3, vus: 3 }, 'mémoire copiée : CLAUDE.md + 2 fichiers de mémoire (.env ignoré)');
egal(copierMemoires(BRUT, conf, { home: HOME }).astrolab.copies, 0, 'deuxième passage : rien recopié');
egal(listerMd(join(BRUT, 'projets', 'astrolab', 'memoire')).map(f => f.chemin), ['claude-code/MEMORY.md', 'claude-code/niveaux.md', 'CLAUDE.md'].sort((a, b) => a.localeCompare(b, 'fr')), 'mémoire du projet listée');

// ---------- Dossiers en lecture ----------
mkdirSync(join(T, 'nas', 'Astrolab', 'src'), { recursive: true });
writeFileSync(join(T, 'nas', 'Astrolab', 'README.md'), '# Astrolab'); writeFileSync(join(T, 'nas', 'Astrolab', 'src', 'main.py'), 'print(1)'); writeFileSync(join(T, 'nas', 'Astrolab', 'id_rsa'), 'clé');
mkdirSync(join(T, 'nas', 'Astrolab', '.git'), { recursive: true });
const racines = racinesProjet(BRUT, entreeProjet(conf, 'astrolab'));
egal(racines.map(r => [r.id, r.existe]), [['memoire', true], ['fichiers', false], ['d0', true]], 'racines : mémoire, fichiers importés (absent), dossier du projet');
egal(listerDossier(racines[2].dir).map(x => x.nom), ['src', 'README.md'], 'liste : dossiers d\'abord, .git et fichier de clés cachés');
egal(lireFichier(racines[2].dir, 'src/main.py').texte, 'print(1)', 'lecture d\'un fichier texte');
egal(lireFichier(join(BRUT, 'projets', 'suivi-test', 'fichiers'), 'uploads/photo.bin').binaire, true, 'fichier binaire : pas de contenu renvoyé');
assert.throws(() => lireFichier(racines[2].dir, '../../Brut/projets/suivi-test/projet.json'), /hors du dossier/); n++; console.log('✓ « .. » refusé');
assert.throws(() => lireFichier(racines[2].dir, 'id_rsa'), /clés/); n++; console.log('✓ fichier de clés refusé');
vrai(cheminSous(racines[2].dir, '/src') .endsWith('src'), 'chemin avec « / » de tête reste sous la racine');

console.log(`\n${n} vérifications réussies (dossier de test : ${T})`);
