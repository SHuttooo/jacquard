#!/usr/bin/env node
// Tests de l'import des exports de conversations (server/importeurs) sur des échantillons synthétiques
// (test/fixtures/conversations). Tout se passe dans un dossier temporaire : rien n'est écrit dans Brut ni dans Suivi.
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, statSync, existsSync, copyFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { importer, regenererCorpus, langue, codeOuLog } from '../server/importeurs/moteur.mjs';
import { masquer } from '../server/importeurs/secrets.mjs';
import { ouvrirZip, ecrireZip } from '../server/importeurs/zip.mjs';
import { sha256Fichier } from '../server/importeurs/commun.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'test', 'fixtures', 'conversations');
const T = mkdtempSync(join(tmpdir(), 'jacquard-archives-'));
const SRC = join(T, 'src'), RACINE = join(T, 'racine'), BRUT = join(RACINE, 'Brut');
let ok = 0;
const vrai = (cond, msg) => { assert.ok(cond, msg); ok++; console.log('✓', msg); };
const egal = (a, b, msg) => { assert.deepEqual(a, b, msg); ok++; console.log('✓', msg); };

// Faux secrets, fabriqués ici pour que le dépôt n'en contienne aucun en clair.
const FAUX = {
  OPENAI: 'sk\u002dproj-' + 'Fx9'.repeat(10),
  MDP: 'Tr0ub4dor' + '&3xZ',
  GITHUB: 'gh\u0070_' + 'T3st'.repeat(9),
  GOOGLE: 'AI\u007aa' + 'Sy'.repeat(17) + 'Q',
  IBAN: 'FR76 3000 6000 0112 3456 7890 189',
  DISCORD: 'M' + 'Tk'.repeat(12) + 'x.' + 'Gh7Kq2' + '.' + 'zP'.repeat(15),
  AWS: 'AKIA' + 'TESTFAKEKEY12345',
};
const remplacer = s => s.replace(/\{\{([A-Z]+)\}\}/g, (_, k) => FAUX[k] ?? _);

function copier(de, vers) {
  for (const e of readdirSync(de, { withFileTypes: true })) {
    const a = join(de, e.name), b = join(vers, e.name);
    if (e.isDirectory()) { mkdirSync(b, { recursive: true }); copier(a, b); }
    else { mkdirSync(dirname(b), { recursive: true }); /\.(json|jsonl|csv|md)$/.test(e.name) ? writeFileSync(b, remplacer(readFileSync(a, 'utf8'))) : copyFileSync(a, b); }
  }
}
function lister(d, out = []) { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); e.isDirectory() ? lister(p, out) : out.push(p); } return out; }
function zipper(dossier, chemin, prefixe = '') { ecrireZip(chemin, lister(dossier).map(f => ({ nom: prefixe + relative(dossier, f).replace(/\\/g, '/'), donnees: readFileSync(f) }))); return chemin; }
const jsonl = f => readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const index = () => { const m = new Map(); for (const x of jsonl(join(BRUT, 'conversations', '_index', 'conversations.jsonl'))) m.set(`${x.dossier}|${x.id}`, x); return m; };

mkdirSync(SRC, { recursive: true });
copier(FIX, SRC);
// Fichier de jetons d'essai créé ici, pas suivi par git (06/12) : le bac à sable de Claude Code masque tout fichier nommé
// .credentials.json, et « git add -A » échouait dans les chantiers (« can only add regular files », code 128).
writeFileSync(join(SRC, 'claude-code', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'NE-DOIT-JAMAIS-ETRE-COPIE' } }, null, 1) + '\n');
const zChatgpt = zipper(join(SRC, 'chatgpt'), join(SRC, 'chatgpt-export.zip'));
const zClaude = zipper(join(SRC, 'claude-ai'), join(SRC, 'data-claude.zip'));
const zGemini = zipper(join(SRC, 'gemini'), join(SRC, 'takeout-gemini.zip'));
const zDiscord = zipper(join(SRC, 'discord', 'paquet'), join(SRC, 'package-discord.zip'));
const empreintesAvant = new Map(lister(SRC).map(f => [f, sha256Fichier(f)]));
const identites = { discord: { ids: ['900000000000000001'], pseudos: [] } };
const maintenant = new Date('2026-11-25T12:00:00Z');

// ---- Secrets ----
{
  for (const [k, v] of Object.entries(FAUX)) { const r = masquer(`avant ${k === 'MDP' ? 'password: ' : ''}${v} après`); vrai(!r.texte.includes(v.replace(/ /g, '').slice(0, 12)) && !r.texte.includes(v) && r.secrets.length === 1, `secret ${k} masqué (${r.secrets[0]?.type})`); }
  const a = masquer(`clé ${FAUX.OPENAI}`).texte, b = masquer(`autre ${FAUX.OPENAI}`).texte;
  egal(a.match(/\[SECRET:[^\]]+\]/)[0], b.match(/\[SECRET:[^\]]+\]/)[0], 'remplacement stable (même secret → même marque)');
  egal(masquer(a).texte, a, 'masquer deux fois ne change rien');
  egal(masquer('horodatage 1783973881281 et id 3000000000000000010 et commande 4111').secrets.length, 0, 'nombres ordinaires (horodatages, ids Discord) non masqués');
  egal(masquer('password: str et pwd: ${SECRET}').secrets.length, 0, 'pas de faux positif sur « password: str » ni sur une variable');
  egal(masquer('uuid 7baa1234-5678-9012-3456b2-b2e71a709644 ; docker -v $PWD:/app ; (root) NOPASSWD: ALL ; s password:\nlogin ; new-password : current').secrets.length, 0, 'pas de faux positif : UUID, $PWD, NOPASSWD, invite « password: » suivie d\'un retour à la ligne');
  egal(masquer('DB_PASSWORD: Sup3rS3cret').secrets.length, 1, 'DB_PASSWORD: valeur masquée');
  vrai(masquer('carte 4111 1111 1111 1111').secrets[0]?.type === 'carte' && masquer('numéro 4111 1111 1111 1112').secrets.length === 0, 'carte validée par Luhn');
}

// ---- Zip ----
{
  const z = join(T, 'rt.zip');
  ecrireZip(z, [{ nom: 'a/é.txt', donnees: Buffer.from('bonjour') }, { nom: 'b.bin', donnees: Buffer.alloc(100000, 7) }]);
  const r = ouvrirZip(z);
  egal([r.lire('a/é.txt').toString(), r.lire('b.bin').length], ['bonjour', 100000], 'zip écrit puis relu (noms UTF-8, deflate)');
  r.fermer();
}

// ---- Essai : rien n'est écrit ----
{
  const r = importer(zChatgpt, { brut: BRUT, essai: true, maintenant });
  egal([r.source, r.statut, r.conversations.nouvelles, r.messages.nouveaux], ['chatgpt', 'nouveau', 2, 7], 'essai ChatGPT : 2 conversations, 7 messages annoncés');
  vrai(!existsSync(RACINE), 'essai : aucun fichier écrit');
}

// ---- Imports réels ----
const R = {};
R.chatgpt = importer(zChatgpt, { brut: BRUT, maintenant });
egal([R.chatgpt.statut, R.chatgpt.conversations.nouvelles, R.chatgpt.messages.nouveaux], ['nouveau', 2, 7], 'ChatGPT importé (branche courante + branche alternative)');
vrai(R.chatgpt.original_contient_secrets && R.chatgpt.secrets_export.openai >= 1 && R.chatgpt.secrets_export['mot-de-passe'] >= 1, 'ChatGPT : export signalé avec secrets (openai, mot-de-passe)');
R.claude = importer(zClaude, { brut: BRUT, maintenant });
egal([R.claude.source, R.claude.conversations.nouvelles, R.claude.messages.nouveaux], ['claude-ai', 1, 3], 'Claude.ai importé (appel d\'outil résumé)');
R.cc = importer(join(SRC, 'claude-code'), { brut: BRUT, machine: 'pc', maintenant });
egal([R.cc.source, R.cc.conversations.nouvelles, R.cc.messages.nouveaux], ['claude-code', 2, 6], 'Claude Code importé (session + historique des invites)');
R.gemini = importer(zGemini, { brut: BRUT, maintenant });
egal([R.gemini.source, R.gemini.conversations.nouvelles, R.gemini.messages.nouveaux], ['gemini', 2, 5], 'Gemini (Takeout) importé, regroupé par jour');
R.ag = importer(join(SRC, 'antigravity'), { brut: BRUT, maintenant });
egal([R.ag.source, R.ag.conversations.nouvelles, R.ag.messages.nouveaux], ['antigravity', 1, 4], 'Antigravity importé (transcription + artefact markdown)');
vrai(R.ag.non_lus.some(x => x.fichier.endsWith('.db')), 'Antigravity : base .db signalée comme non lue');
R.discord = importer(zDiscord, { brut: BRUT, maintenant });
egal([R.discord.source, R.discord.conversations.nouvelles, R.discord.messages.nouveaux], ['discord', 2, 3], 'Discord (paquet de données, json et csv) importé');
R.dce = importer(join(SRC, 'discord', 'dce'), { brut: BRUT, identites, maintenant });
egal([R.dce.source, R.dce.conversations.mises_a_jour, R.dce.messages.nouveaux], ['discord', 1, 1], 'DiscordChatExporter : même canal reconnu, seul le message nouveau est ajouté');

// ---- Contenu des fils ----
{
  const I = index();
  const cc = I.get('claude-code/pc|cc-sess-0001');
  const lignes = jsonl(join(BRUT, 'conversations', cc.chemin));
  egal(lignes[0].type, 'conversation', 'fil : première ligne = en-tête de conversation');
  const msgs = lignes.slice(1);
  egal(msgs.map(m => `${m.role}:${m.auteur}`), ['user:proprio', 'tool:claude-test', 'assistant:claude-test', 'system:systeme', 'user:proprio'], 'Claude Code : rôles et auteurs (rappels, relais et résultats d\'outils écartés du corpus)');
  vrai(msgs[1].texte.startsWith('🔧 Bash : npm test'), 'appel d\'outil résumé en une ligne');
  egal(msgs[4].texte, 'Merci, pense aussi à la doc du serveur', 'message arrivé par un projet (<wake>) : texte de l’utilisateur extrait');
  vrai(!msgs[0].texte.includes('Rappel interne'), 'rappels système retirés du texte');
  vrai(cc.chemin.startsWith('claude-code/pc/fils/2026/03/2026-03-01_'), `rangement fils/AAAA/MM (${cc.chemin})`);
  vrai(existsSync(join(BRUT, 'conversations', cc.chemin.replace(/\.jsonl$/, '.md'))), 'version .md lisible à côté');
  const cg = jsonl(join(BRUT, 'conversations', I.get('chatgpt|cg-conv-0001').chemin)).slice(1);
  egal(cg.filter(m => m.branche_alternative).map(m => m.id), ['n2b'], 'ChatGPT : réponse régénérée marquée branche_alternative');
  egal(cg.find(m => m.id === 'n3').pieces_jointes.includes('cv.png'), true, 'ChatGPT : pièce jointe notée par son nom');
  const dce = jsonl(join(BRUT, 'conversations', I.get('discord|222').chemin)).slice(1);
  egal(dce.map(m => m.auteur), ['proprio', 'Ami'], 'Discord : auteur = proprio selon identites, sinon le pseudo');
  const credentials = lister(BRUT).filter(f => /credentials/i.test(f));
  egal(credentials.length, 0, 'fichier de jetons (.credentials.json) jamais copié');
  vrai(!lister(BRUT).some(f => f.endsWith('.db')), 'base binaire Antigravity non copiée');
  const man = JSON.parse(readFileSync(join(BRUT, 'conversations', R.chatgpt.export, 'manifeste.json'), 'utf8'));
  vrai(man.original_contient_secrets === true && man.copie === 'masquee' && man.sha256 === sha256Fichier(zChatgpt) && man.chemin_origine && man.nb_conversations === 2, 'manifeste : origine, sha256, compteurs, original_contient_secrets');
}

// ---- Dédoublonnage ----
{
  egal(importer(zChatgpt, { brut: BRUT, maintenant }).statut, 'deja-importe', 'ré-import du même export ChatGPT : ignoré');
  egal(importer(join(SRC, 'claude-code'), { brut: BRUT, machine: 'pc', maintenant }).statut, 'deja-importe', 'ré-import du même dossier Claude Code : ignoré');
  // Export plus récent : un message de plus dans la conversation 1, une conversation nouvelle.
  const conv = JSON.parse(readFileSync(join(SRC, 'chatgpt', 'conversations.json'), 'utf8'));
  conv[0].mapping.n4.children = ['n5'];
  conv[0].mapping.n5 = { id: 'n5', parent: 'n4', children: [], message: { id: 'n5', author: { role: 'user' }, create_time: 1767262500, content: { content_type: 'text', parts: ['Merci, et pour le salaire ?'] }, metadata: {} } };
  conv[0].current_node = 'n5';
  conv.push({ title: 'Nouvelle question', create_time: 1767400000, conversation_id: 'cg-conv-0003', current_node: 'k1', mapping: { k1: { id: 'k1', parent: null, children: [], message: { id: 'k1', author: { role: 'user' }, create_time: 1767400000, content: { content_type: 'text', parts: ['Une nouvelle conversation.'] }, metadata: {} } } } });
  const d2 = join(T, 'chatgpt-v2'); mkdirSync(d2);
  writeFileSync(join(d2, 'conversations.json'), JSON.stringify(conv));
  const r = importer(zipper(d2, join(T, 'chatgpt-export-v2.zip')), { brut: BRUT, maintenant: new Date('2026-11-26T12:00:00Z') });
  egal([r.conversations.nouvelles, r.conversations.mises_a_jour, r.conversations.inchangees, r.messages.nouveaux], [1, 1, 1, 2], 'export plus récent : seulement les messages nouveaux');
  const f = join(BRUT, 'conversations', index().get('chatgpt|cg-conv-0001').chemin);
  const l = jsonl(f);
  egal([l.length, l.at(-1).id, new Set(l.slice(1).map(m => m.id)).size], [7, 'n5', 6], 'fil complété par ajout, sans doublon ni écrasement');
  vrai(readFileSync(f.replace(/\.jsonl$/, '.md'), 'utf8').includes('Ajouté le 2026-11-26'), '.md complété par ajout');
  // Même session Claude Code vue depuis le NAS.
  const nas = join(T, 'cc-nas', 'projects', 'demo'); mkdirSync(nas, { recursive: true });
  copyFileSync(join(SRC, 'claude-code', 'projects', 'C--Users-test-Projets-demo', 'cc-sess-0001.jsonl'), join(nas, 'cc-sess-0001.jsonl'));
  const rn = importer(join(T, 'cc-nas'), { brut: BRUT, machine: 'nas', maintenant });
  egal([rn.statut, rn.doublons, index().get('claude-code/nas|cc-sess-0001').doublon_de], ['nouveau', 1, 'claude-code/pc|cc-sess-0001'], 'même session sur NAS et PC : doublon_de dans l\'index');
}

// ---- Corpus ----
{
  const s = regenererCorpus(BRUT);
  const lignes = readdirSync(join(BRUT, 'corpus', 'proprio')).filter(f => f.startsWith('messages-')).flatMap(f => jsonl(join(BRUT, 'corpus', 'proprio', f)));
  egal(lignes.length, s.total, 'corpus : stats cohérentes avec les fichiers');
  const textes = lignes.map(l => l.texte).join('\n');
  vrai(!/Salut l’utilisateur|Brief automatique|Les tests passent|Voici une estimation|Le plan est écrit/.test(textes), 'corpus : seulement les messages de l’utilisateur');
  vrai(textes.includes('Merci, pense aussi à la doc') && textes.includes('On se voit demain') && textes.includes('capital of Australia') && textes.includes('salaire'), 'corpus : messages de toutes les sources');
  vrai(lignes.every(l => l.chemin && /#L\d+$/.test(l.chemin) && l.source && l.canal && l.horodatage && typeof l.longueur === 'number'), 'corpus : chemin#Ln, source, canal, horodatage, longueur');
  vrai(lignes.find(l => l.texte.includes('os.listdir')).code_ou_log === true && lignes.find(l => l.texte.includes('salaire')).code_ou_log === false, 'corpus : drapeau code_ou_log');
  egal([lignes.find(l => l.texte.includes('Australia')).langue, lignes.find(l => l.texte.includes('salaire')).langue], ['en', 'fr'], 'corpus : langue fr/en');
  vrai(s.doublons_ignores >= 1 && lignes.filter(l => l.texte.startsWith('Corrige le bug du serveur')).length === 1, 'corpus : invite vue deux fois (session + historique, NAS + PC) gardée une fois');
  vrai(lignes.some(l => l.canal === 'discord:Serveur Test') && lignes.some(l => l.canal === 'discord:mp'), 'corpus : canal discord:{serveur}');
  vrai(langue('ok') === null && codeOuLog('Bonjour, voici ma question sur le projet.') === false, 'heuristiques sans faux positif sur un texte court');
}

// ---- Aucun secret en clair nulle part (fils, .md, index, corpus, copies d'export, zips compris) ----
{
  // Valeurs entières, et morceaux distinctifs (un secret coupé avant masquage laisserait un bout en clair).
  const valeurs = [...Object.values(FAUX).flatMap(v => [v, v.replace(/ /g, '')]), 'Fx9Fx9Fx9', 'T3stT3st', 'SySySySy', 'TESTFAKEKEY', 'Gh7Kq2', 'Tr0ub4dor', '0112 3456'];
  const fuites = [];
  for (const f of lister(BRUT)) {
    const contenus = f.endsWith('.zip') ? (() => { const z = ouvrirZip(f); const c = z.entrees.map(e => z.lire(e).toString('utf8')); z.fermer(); return c; })() : [readFileSync(f, 'utf8')];
    for (const c of contenus) for (const v of valeurs) if (c.includes(v)) fuites.push(relative(BRUT, f));
  }
  egal(fuites, [], 'aucun faux secret en clair dans Brut (fils, .md, corpus, exports, zips)');
  vrai(lister(BRUT).some(f => f.endsWith('.jsonl') && readFileSync(f, 'utf8').includes('[SECRET:')), 'secrets remplacés par [SECRET:type:empreinte]');
}

// ---- Originaux intacts ----
{
  const changes = lister(SRC).filter(f => empreintesAvant.has(f) && sha256Fichier(f) !== empreintesAvant.get(f));
  egal(changes, [], 'exports originaux non modifiés');
  vrai(readFileSync(join(SRC, 'chatgpt', 'conversations.json'), 'utf8').includes(FAUX.OPENAI), 'l\'original garde son contenu (lecture seule)');
}

// ---- Titre donné par l'application de bureau : seulement pour sa session ----
{
  const d = join(T, 'cc-titres', 'projects', 'p');
  mkdirSync(join(d, 'autre-session'), { recursive: true });
  copyFileSync(join(SRC, 'claude-code', 'projects', 'C--Users-test-Projets-demo', 'cc-sess-0001.jsonl'), join(d, 'cc-sess-0001.jsonl'));
  writeFileSync(join(d, 'autre-session', 'custom-title.json'), JSON.stringify({ customTitle: 'Titre d\'une autre session' }));
  const b3 = join(T, 'racine3', 'Brut');
  importer(join(T, 'cc-titres'), { brut: b3, machine: 'pc', maintenant });
  const x = jsonl(join(b3, 'conversations', '_index', 'conversations.jsonl')).find(c => c.id === 'cc-sess-0001');
  vrai(!x.titre.includes('autre session') && x.titre.includes('Corrige le bug'), 'titre custom-title.json appliqué seulement à sa propre session');
}

// ---- Script, chemins permis, dépôt nocturne ----
{
  const { lancerImport, cheminPermis, importerDepot } = await import('../server/archives-conversations.mjs');
  const brut2 = join(T, 'racine2', 'Brut');
  const essai = await lancerImport(ROOT, { chemins: [zClaude], essai: true, brut: brut2 });
  vrai(essai.essai === true && essai.par_source['claude-ai']?.conversations_nouvelles === 1 && !existsSync(brut2), 'script en essai (JSON) : compteurs, rien écrit');
  const vraiImport = await lancerImport(ROOT, { chemins: [zClaude, join(SRC, 'chatgpt', 'conversations.json')], essai: false, brut: brut2 });
  vrai(vraiImport.par_source['claude-ai'].nouveaux === 1 && vraiImport.par_source.chatgpt.conversations_nouvelles === 2 && vraiImport.corpus?.total >= 1, 'script : import réel de plusieurs exports + corpus régénéré');
  egal(cheminPermis(ROOT, join(ROOT, 'test', 'fixtures', 'conversations', 'claude-ai')).ok, true, 'chemin sous le dépôt : permis');
  egal(cheminPermis(ROOT, tmpdir()).ok, false, 'chemin hors des racines : refusé');
  { const r = cheminPermis(ROOT, join(SRC, 'claude-code', '.credentials.json')); egal(r.ok === false && /jetons/.test(r.raison || ''), true, 'fichier de jetons : refusé (pour son nom)'); }
  const depot = join(brut2, '_depot'); mkdirSync(depot, { recursive: true });
  copyFileSync(zGemini, join(depot, 'takeout.zip'));
  copyFileSync(zClaude, join(depot, 'claude-deja-vu.zip'));
  writeFileSync(join(depot, 'notes.txt'), 'pas un export');
  const d = await importerDepot(ROOT, { brut: brut2 });
  const traites = join(depot, '_traites', new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris' }).format(new Date()));
  vrai(existsSync(join(traites, 'takeout.zip')) && existsSync(join(traites, 'claude-deja-vu.zip')) && !existsSync(join(depot, 'takeout.zip')), 'dépôt : exports importés puis DÉPLACÉS dans _traites/AAAA-MM-JJ');
  vrai(existsSync(join(depot, 'notes.txt')) && d.restes.some(x => x.nom === 'notes.txt'), 'dépôt : fichier non reconnu laissé en place et signalé');
}

console.log(`\n${ok} vérifications réussies (dossier de test : ${T})`);
