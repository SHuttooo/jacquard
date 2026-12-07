#!/usr/bin/env node
// Tests de la vue « Conversations » (server/conversations-vue.mjs) et des formats d'export rencontrés en vrai, sur des
// échantillons SYNTHÉTIQUES dans un dossier temporaire (jamais le vrai Brut) :
//   - ChatGPT, claude.ai, Gemini (Takeout JSON), Discord (paquet) : fixtures du dépôt (test/fixtures/conversations)
//   - Claude Code : session qui commence par plus de 8 Ko de métadonnées (cas réel d'une session de 91 Mo jamais archivée)
//   - Gemini : Takeout « Mon activité » en français, en HTML, avec un autre produit (Recherche) à ignorer, nom en NFD
//   - Discord : paquet récent (dossier « Messages » avec majuscule, clés ID/Timestamp/Contents/Attachments)
// Puis : index de recherche, liste (sources, filtres, période, pages), recherche plein texte, lecture d'un fil (ordre,
// outils cachés, pages), masque N3 (titre et message) levé seulement sur demande, chemins hors de Brut refusés.
// Usage : node --no-warnings scripts/test-conversations-vue.mjs
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { importer } from '../server/importeurs/moteur.mjs';
import { mettreAJourRecherche } from '../server/recherche-conversations.mjs';
import { listerConversations, lireConversation, nomSource } from '../server/conversations-vue.mjs';
import { confPrive } from '../server/prive.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'test', 'fixtures', 'conversations');
const T = mkdtempSync(join(tmpdir(), 'jacquard-conv-vue-'));
const BRUT = join(T, 'Brut');
const DB = join(T, 'data', 'conversations-recherche.db');
let n = 0;
const vrai = (c, m) => { assert.ok(c, m); n++; console.log('✓', m); };
const egal = (a, b, m) => { assert.deepEqual(a, b, m); n++; console.log('✓', m); };
const maintenant = new Date('2026-11-26T12:00:00Z');
const prive = confPrive(ROOT);

// ---------- Échantillons ----------
// Claude Code : 3 lignes de métadonnées dont un instantané de fichiers de 12 Ko, puis la conversation.
const CC = join(T, 'claude-projects', 'C--Users-test-Projets-robot');
mkdirSync(CC, { recursive: true });
const sid = '11111111-2222-3333-4444-555555555555';
const cc = [
  { type: 'custom-title', customTitle: 'Robot balancier : réglage PID', sessionId: sid },
  { type: 'mode', mode: 'normal', sessionId: sid },
  { type: 'file-history-snapshot', messageId: 'x', snapshot: { trackedFileBackups: { 'a.txt': 'z'.repeat(12000) } } },
  { type: 'user', sessionId: sid, uuid: 'u1', parentUuid: null, timestamp: '2026-11-20T10:00:00Z', cwd: 'C:\\Users\\test\\Projets\\robot', message: { role: 'user', content: 'Comment régler le PID du robot balancier ?' } },
  { type: 'assistant', sessionId: sid, uuid: 'a1', parentUuid: 'u1', timestamp: '2026-11-20T10:00:05Z', message: { role: 'assistant', model: 'claude-test', content: [{ type: 'text', text: 'Commence par le gain proportionnel, puis ajoute le dérivé.' }, { type: 'tool_use', name: 'Read', input: { file_path: 'pid.py' } }] } },
];
writeFileSync(join(CC, `${sid}.jsonl`), cc.map(x => JSON.stringify(x)).join('\n') + '\n');
vrai(readFileSync(join(CC, `${sid}.jsonl`), 'utf8').indexOf('"type":"user"') > 8000, 'échantillon Claude Code : premier message après 8 Ko');

// Gemini, Takeout en français, HTML, deux produits ; dossier « Mon activité » écrit en NFD.
const MA = join(T, 'takeout-fr', 'Takeout', 'Mon activite\u0301');
mkdirSync(join(MA, 'Applications Gemini'), { recursive: true });
mkdirSync(join(MA, 'Recherche'), { recursive: true });
const cellule = (titre, date, rep) => `<div class="outer-cell mdl-cell"><div class="mdl-grid"><div class="header-cell mdl-cell"><p class="mdl-typography--title">X<br></p></div><div class="content-cell mdl-cell mdl-typography--body-1">${titre}<br>${date}<br>${rep}</div><div class="content-cell mdl-cell">Produits :<br>&emsp;X<br></div></div></div>`;
writeFileSync(join(MA, 'Applications Gemini', 'MonActivite\u0301.html'), `<html><body><div class="mdl-grid">${cellule('Requête envoyée : Explique la loi de Coulomb', '26 nov. 2026, 14:03:12 UTC+1', '<p>La force entre deux charges…</p>')}${cellule('Requête envoyée : Et en magnétisme ?', '26 nov. 2026, 14:05:00 UTC+1', '<p>Le champ magnétique…</p>')}</div><p>Gemini Apps</p></body></html>`);
writeFileSync(join(MA, 'Recherche', 'MonActivite\u0301.html'), `<html><body><div class="mdl-grid">${cellule('Vous avez recherché : météo Lyon', '26 nov. 2026, 09:00:00 UTC+1', '')}</div></body></html>`);

// Discord, paquet récent : « Messages/c<id>/ », clés en majuscules, index.json.
const DM = join(T, 'discord-recent', 'Messages');
mkdirSync(join(DM, 'c333'), { recursive: true });
writeFileSync(join(DM, 'index.json'), JSON.stringify({ 333: 'Direct Message with ami#0001' }));
writeFileSync(join(DM, 'c333', 'channel.json'), JSON.stringify({ id: '333', type: 'DM', recipients: ['1', '2'] }));
writeFileSync(join(DM, 'c333', 'messages.json'), JSON.stringify([
  { ID: '9002', Timestamp: '2026-11-21 20:15:00', Contents: 'on se voit demain pour le projet robot ?', Attachments: '' },
  { ID: '9001', Timestamp: '2026-11-21 20:10:00', Contents: 'salut', Attachments: 'https://cdn.discordapp.com/attachments/1/2/photo.png?ex=1' },
]));

// ChatGPT avec un sujet privé (N3) : titre et un message.
const CGP = join(T, 'chatgpt-prive'); mkdirSync(CGP);
writeFileSync(join(CGP, 'conversations.json'), JSON.stringify([{
  id: 'cg-prive-1', conversation_id: 'cg-prive-1', title: 'Rendez-vous chez le médecin', create_time: 1795600000, update_time: 1795600100, current_node: 'n3',
  mapping: {
    n1: { id: 'n1', parent: null, message: { id: 'm1', author: { role: 'user' }, create_time: 1795600000, content: { content_type: 'text', parts: ['Mon médecin m\'a prescrit un traitement, résume-moi la notice'] } } },
    n2: { id: 'n2', parent: 'n1', message: { id: 'm2', author: { role: 'assistant' }, create_time: 1795600050, content: { content_type: 'text', parts: ['Voici un résumé général de la notice.'] }, metadata: { model_slug: 'gpt-test' } } },
    n3: { id: 'n3', parent: 'n2', message: { id: 'm3', author: { role: 'user' }, create_time: 1795600100, content: { content_type: 'text', parts: ['Merci, et pour le robot balancier ?'] } } },
  },
}]));

// ---------- Imports ----------
const imp = (chemin, o = {}) => { const r = importer(chemin, { brut: BRUT, maintenant, ...o }); assert.ok(!r.erreur, r.erreur); return r; };
const R = {
  chatgpt: imp(join(SRC, 'chatgpt')),
  claude: imp(join(SRC, 'claude-ai')),
  gemini: imp(join(SRC, 'gemini')),
  discord: imp(join(SRC, 'discord', 'paquet')),
  cc: imp(join(T, 'claude-projects'), { machine: 'pc', source: 'claude-code' }),
  geminiFr: imp(join(T, 'takeout-fr')),
  discordRecent: imp(join(T, 'discord-recent')),
  cgPrive: imp(CGP),
};
egal([R.cc.source, R.cc.conversations.nouvelles, R.cc.messages.nouveaux >= 2], ['claude-code', 1, true], 'Claude Code : session à longues métadonnées importée (titre + messages)');
egal([R.geminiFr.source, R.geminiFr.messages.nouveaux], ['gemini', 4], 'Gemini FR (HTML) : 2 invites + 2 réponses, la Recherche est ignorée');
egal([R.discordRecent.source, R.discordRecent.messages.nouveaux], ['discord', 2], 'Discord, paquet récent (« Messages/ », clés en majuscules) importé');
egal(R.cgPrive.source, 'chatgpt', 'ChatGPT : export avec sujet privé importé');

// ---------- Index de recherche ----------
const idx = mettreAJourRecherche(BRUT, DB);
vrai(idx.conversations >= 10 && existsSync(DB), `index construit (${idx.conversations} conversations)`);

// ---------- Liste ----------
const tout = listerConversations(DB, { prive, limite: 200 }, maintenant);
const sources = Object.fromEntries(tout.sources.map(s => [s.source, s.n]));
vrai(['chatgpt', 'claude-ai', 'gemini', 'discord', 'claude-code/pc'].every(s => sources[s] > 0), `sources présentes : ${Object.keys(sources).join(', ')}`);
egal(tout.total, tout.conversations.length, 'liste complète : total = lignes');
const dates = tout.conversations.map(c => c.fin || c.debut);
vrai(dates.every((d, i) => i === 0 || String(dates[i - 1]) >= String(d)), 'liste triée du plus récent au plus ancien');
const cc1 = tout.conversations.find(c => c.source === 'claude-code/pc');
egal([cc1.titre, cc1.source_nom, cc1.projet], ['Robot balancier : réglage PID', 'Claude Code · pc', 'robot'], 'Claude Code : titre de la session, nom de source lisible, projet');
const gFr = tout.conversations.find(c => c.cle === 'gemini|gemini-2026-11-26');
vrai(gFr && gFr.debut === '2026-11-26T13:03:12.000Z', `Gemini FR : heure « UTC+1 » convertie (${gFr?.debut})`);
const masqueTitre = tout.conversations.find(c => c.cle === 'chatgpt|cg-prive-1');
egal([masqueTitre.titre, masqueTitre.titre_masque], [prive.masque_titre || '[titre privé masqué]', true], 'N3 : titre privé masqué dans la liste');
const visible = listerConversations(DB, { prive, tout_voir: true, limite: 200 }, maintenant).conversations.find(c => c.cle === 'chatgpt|cg-prive-1');
egal(visible.titre, 'Rendez-vous chez le médecin', 'N3 : titre montré quand l’utilisateur lève le masque');

// Filtres : source (une ou plusieurs), période, pages.
const seuleDiscord = listerConversations(DB, { prive, source: 'discord', limite: 200 }, maintenant);
vrai(seuleDiscord.total >= 3 && seuleDiscord.conversations.every(c => c.source.startsWith('discord')), `filtre source discord (${seuleDiscord.total})`);
const deux = listerConversations(DB, { prive, source: 'gemini,claude-ai', limite: 200 }, maintenant);
vrai(deux.conversations.every(c => /^(gemini|claude-ai)/.test(c.source)) && new Set(deux.conversations.map(c => c.source)).size === 2, 'filtre sur deux sources');
const semaine = listerConversations(DB, { prive, periode: '7j', limite: 200 }, maintenant);
vrai(semaine.total > 0 && semaine.total < tout.total && semaine.conversations.every(c => (c.fin || c.debut) >= '2026-11-19'), `période 7 jours (${semaine.total} sur ${tout.total})`);
const p1 = listerConversations(DB, { prive, limite: 3 }, maintenant), p2 = listerConversations(DB, { prive, limite: 3, decalage: 3 }, maintenant);
vrai(p1.conversations.length === 3 && p2.conversations.length >= 1 && !p2.conversations.some(c => p1.conversations.find(x => x.cle === c.cle)), 'pages sans recouvrement');

// Recherche plein texte (accents ignorés), extrait, N3 masqué dans l'extrait.
const rob = listerConversations(DB, { prive, q: 'robot balancier', limite: 20 }, maintenant);
vrai(rob.total >= 2 && rob.conversations.some(c => c.cle.startsWith('claude-code/pc|')) && rob.conversations.every(c => c.extrait), `recherche « robot balancier » : ${rob.total} conversations, avec extraits`);
egal(listerConversations(DB, { prive, q: 'coulomb' }, maintenant).conversations.map(c => c.source), ['gemini'], 'recherche dans Gemini FR');
egal(listerConversations(DB, { prive, q: 'meteo lyon' }, maintenant).total, 0, 'activité « Recherche » Google absente');
const medic = listerConversations(DB, { prive, q: 'prescrit' }, maintenant);
vrai(medic.extraits_prives_masques >= 1 && medic.conversations[0].extrait.texte === (prive.masque || '[extrait privé masqué]'), 'N3 : extrait privé masqué dans la recherche');
vrai(listerConversations(DB, { prive, q: 'discord', source: 'chatgpt' }, maintenant).total === 0, 'recherche + filtre source combinés');

// ---------- Lecture d'un fil ----------
const fil = lireConversation(BRUT, DB, cc1.cle, { prive });
egal([fil.titre, fil.total, fil.messages[0].auteur, fil.messages[0].texte], ['Robot balancier : réglage PID', 2, 'proprio', 'Comment régler le PID du robot balancier ?'], 'fil Claude Code : messages dans l\'ordre, auteur l’utilisateur');
vrai(fil.outils_et_systeme_caches >= 1 && fil.fichier.startsWith('Brut/conversations/claude-code/pc/fils/'), 'appels d\'outils cachés par défaut, chemin dans Brut');
const filOutils = lireConversation(BRUT, DB, cc1.cle, { prive, outils: true });
vrai(filOutils.total === 3 && filOutils.messages.some(m => m.role === 'tool'), 'option outils : appels d\'outils montrés');
const page = lireConversation(BRUT, DB, cc1.cle, { prive, limite: 1, decalage: 1 });
egal([page.total, page.messages.length, page.messages[0].n], [2, 1, 1], 'fil par pages (décalage)');
const cg = lireConversation(BRUT, DB, 'chatgpt|cg-prive-1', { prive });
vrai(cg.titre === (prive.masque_titre || '[titre privé masqué]') && cg.messages[0].masque && !cg.messages[2].masque && cg.prives_masques === 2, 'N3 : titre et message privés masqués, le reste lisible');
const cgVu = lireConversation(BRUT, DB, 'chatgpt|cg-prive-1', { prive, tout_voir: true });
vrai(!cgVu.prives_masques && cgVu.messages[0].texte.includes('médecin'), 'N3 : tout lisible quand le masque est levé');
const gem = lireConversation(BRUT, DB, 'gemini|gemini-2026-11-26', { prive });
egal(gem.messages.map(m => m.auteur), ['proprio', 'gemini', 'proprio', 'gemini'], 'fil Gemini : invite puis réponse, dans l\'ordre');
const dis = lireConversation(BRUT, DB, 'discord|333', { prive });
egal([dis.messages[0].texte, dis.messages[0].pieces_jointes], ['salut', ['photo.png']], 'fil Discord : ordre chronologique, pièce jointe nommée');
egal(nomSource('claude-code/nas'), 'Claude Code · nas', 'nom de source lisible');

// ---------- Refus ----------
assert.throws(() => lireConversation(BRUT, DB, 'chatgpt|inexistant', { prive }), e => e.code === 'INTROUVABLE'); n++; console.log('✓ clé inconnue : introuvable');
{
  // Index trafiqué : un chemin qui sortirait de Brut/conversations est refusé.
  const { DatabaseSync } = await import('node:sqlite');
  const d = new DatabaseSync(DB);
  writeFileSync(join(T, 'secret.jsonl'), '{"type":"conversation"}\n{"texte":"secret","role":"user"}\n');
  d.prepare(`INSERT INTO convs (cle, dossier, source, id, titre, chemin) VALUES ('x|evasion', 'x', 'x', 'evasion', 'évasion', '../../secret.jsonl')`).run();
  d.close();
  assert.throws(() => lireConversation(BRUT, DB, 'x|evasion', { prive }), /hors de Brut/); n++; console.log('✓ chemin hors de Brut/conversations : refusé');
}
assert.throws(() => listerConversations(join(T, 'absent.db'), {}), e => e.code === 'SANS_INDEX'); n++; console.log('✓ index absent : message clair');

console.log(`\n${n} vérifications réussies (dossier de test : ${T})`);
