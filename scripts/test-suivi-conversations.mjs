#!/usr/bin/env node
// Tests du suivi continu des conversations : synchro incrémentale, titres, lecteurs Codex et Jacquard, rattachements,
// recherche plein texte, santé, routines horaires/mensuelles. Tout se passe dans un dossier temporaire (faux ~/.claude,
// ~/.codex, faux Brut) : rien n'est lu ni écrit dans les vrais dossiers.
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, readdirSync, existsSync, statSync, utimesSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { synchroniser, enrichirDepuisFils, indexerCopiesBrutes, titrerParModele, noterTitresAFaire } from '../server/importeurs/incremental.mjs';
import { titreHeuristique, meilleurTitre, rangTitre } from '../server/importeurs/titres.mjs';
import { projetDe } from '../server/importeurs/projets.mjs';
import { titresBureau } from '../server/importeurs/bureau.mjs';
import { verrouIndex } from '../server/importeurs/verrou.mjs';
import { bilanSante, conversationsAExtraire, filsDejaTraites } from '../server/importeurs/sante.mjs';
import { mettreAJourRecherche, chercherConversations, periodeDe, requeteFts } from '../server/recherche-conversations.mjs';
import { cleRoutine } from '../server/routines.mjs';
import { importer } from '../server/importeurs/moteur.mjs';

const T = mkdtempSync(join(tmpdir(), 'jacquard-suivi-'));
let ok = 0;
const vrai = (c, m) => { assert.ok(c, m); ok++; console.log('✓', m); };
const egal = (a, b, m) => { assert.deepEqual(a, b, m); ok++; console.log('✓', m); };
const ecrire = (f, lignes) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, lignes.map(l => JSON.stringify(l)).join('\n') + '\n'); };
const ajouterL = (f, lignes) => appendFileSync(f, lignes.map(l => JSON.stringify(l)).join('\n') + '\n');
const jsonl = f => readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const BRUT = join(T, 'Brut');
const index = () => { const m = new Map(); for (const x of jsonl(join(BRUT, 'conversations', '_index', 'conversations.jsonl'))) m.set(`${x.dossier}|${x.id}`, x); return m; };
function lister(d, out = []) { if (!existsSync(d)) return out; for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); e.isDirectory() ? lister(p, out) : out.push(p); } return out; }

// ---- Titres ----
{
  egal(titreHeuristique('salut, je veux apprendre pytorch. Je suis proprio'), 'Apprendre pytorch', 'heuristique : salutation et « je veux » retirés, première phrase');
  vrai(!/[\\/]/.test(titreHeuristique('regarde C:\\Users\\x\\Projets\\robot\\notes.md et dis-moi ce qui manque')), 'heuristique : chemins retirés');
  egal(titreHeuristique('<etat_actuel>\nNiveau de sécurité : Édition — blabla.\n</etat_actuel>\n\nÉpreuve E08. Retiens ce fait'), 'Épreuve E08. Retiens ce fait', 'heuristique : bloc <etat_actuel> retiré en entier');
  egal(titreHeuristique('[projet:jacquard] Il faut qu&#39;on range le NAS'), "Il faut qu'on range le NAS", 'heuristique : préfixe [projet] et entités HTML');
  vrai(titreHeuristique('x'.repeat(200)).length <= 70, 'heuristique : 70 caractères au plus');
  egal(titreHeuristique('/compact'), null, 'heuristique : une commande seule ne fait pas un titre');
  egal(meilleurTitre({ titre: 'Session', origine: 'bureau' }, { titre: 'Faire le CV', origine: 'heuristique' }), { titre: 'Faire le CV', origine: 'heuristique' }, 'titre générique ignoré même de rang haut');
  egal(meilleurTitre({ titre: 'A', origine: 'ai-title' }, { titre: 'B', origine: 'session' }, { titre: 'C', origine: 'bureau' }).titre, 'B', 'rang : session > bureau > ai-title');
  vrai(rangTitre('modele-local') > rangTitre('heuristique') && rangTitre('application') > rangTitre('modele-local'), 'rang : application > modèle local > heuristique');
  egal(projetDe('C:\\Users\\M\\Documents\\Projets\\Astrolab\\.claude\\worktrees\\funny-x'), 'Astrolab', 'projet : worktree ramené au projet');
  egal(projetDe('C:\\Users\\M\\AppData\\Local\\Temp\\jacquard-banc-ab12\\projets\\essai'), 'jacquard-bancs', 'projet : bancs d\'essai regroupés');
  egal(projetDe('/app/data/projets/veille'), 'jacquard/veille', 'projet : projet de Jacquard sur le NAS');
}

// ---- Fausses sources ----
const HOME = join(T, 'home');
const CC = join(HOME, '.claude', 'projects', 'C--Users-M-Projets-nas');
const S1 = join(CC, 'sess-1111.jsonl'), S2 = join(CC, 'sess-2222.jsonl'), SA = join(CC, 'sess-1111', 'subagents', 'agent-abc.jsonl');
const base = (sid, type, extra) => ({ sessionId: sid, cwd: 'C:\\Users\\M\\Projets\\nas', version: '3', entrypoint: 'cli', type, timestamp: '2026-11-20T10:00:00.000Z', ...extra });
ecrire(S1, [
  base('sess-1111', 'user', { uuid: 'u1', message: { role: 'user', content: 'salut, configure sonarr pour les torrents manuels' } }),
  base('sess-1111', 'assistant', { uuid: 'a1', timestamp: '2026-11-20T10:01:00.000Z', message: { model: 'claude-x', content: [{ type: 'text', text: 'Je regarde la config de Sonarr.' }] } }),
  base('sess-1111', 'assistant', { uuid: 'a2', timestamp: '2026-11-20T10:01:30.000Z', message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } }),
  { type: 'ai-title', aiTitle: 'Configurer Sonarr', sessionId: 'sess-1111' },
]);
ecrire(SA, [base('sess-1111', 'user', { uuid: 's1', isSidechain: true, message: { role: 'user', content: 'Liste les fichiers de config' } })]);
// Session lancée depuis un fil de projet (relais) puis renommée dans l'appli de bureau.
ecrire(S2, [
  base('sess-2222', 'user', { uuid: 'r1', message: { role: 'user', content: '<relay from="coordinator"><note>Mission : rendre le suivi des conversations très bon.\nDétails…</note></relay>' } }),
  base('sess-2222', 'user', { uuid: 'r2', timestamp: '2026-11-20T10:05:00.000Z', message: { role: 'user', content: '<wake reason="mention"><message from="human">vas-y</message></wake>' } }),
]);
// Application de bureau (titres) : un faux dossier claude-code-sessions.
const BUREAU = join(T, 'bureau', 'claude-code-sessions', 'acc', 'org');
mkdirSync(BUREAU, { recursive: true });
writeFileSync(join(BUREAU, 'local_aaa.json'), JSON.stringify({ cliSessionId: 'sess-2222', title: 'Suivi des conversations', titleSource: 'auto', remoteControlSpawn: { projectThreadChild: true }, lastActivityAt: 2, remoteMcpServersConfig: { secret: 'ne-pas-lire' } }));
writeFileSync(join(BUREAU, 'local_bbb.json'), JSON.stringify({ cliSessionId: 'sess-1111', title: 'Local session (from a project)', lastActivityAt: 1 }));
const bureau = titresBureau([join(T, 'bureau', 'claude-code-sessions')]);
egal(bureau.get('sess-2222')?.titre, 'Suivi des conversations', 'appli de bureau : titre lu par cliSessionId');
egal(bureau.get('sess-1111')?.titre, null, 'appli de bureau : « Local session (from a project) » ignoré');
vrai(!JSON.stringify([...bureau.values()]).includes('ne-pas-lire'), 'appli de bureau : rien d\'autre que le titre n\'est gardé');
// Codex
const CX = join(HOME, '.codex');
const R1 = join(CX, 'sessions', '2026', '11', '21', 'rollout-2026-11-21T10-00-00-cx-1.jsonl');
ecrire(R1, [
  { timestamp: '2026-11-21T10:00:00Z', type: 'session_meta', payload: { id: 'cx-1', cwd: 'C:\\Users\\M\\Projets\\robot', originator: 'Codex Desktop' } },
  { timestamp: '2026-11-21T10:00:01Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>cwd</environment_context>' }] } },
  { timestamp: '2026-11-21T10:00:02Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'entraîne le robot balancier avec PPO' }] } },
  { timestamp: '2026-11-21T10:00:03Z', type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{"command":["python","train.py"]}' } },
  { timestamp: '2026-11-21T10:00:04Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Entraînement lancé.' }] } },
]);
ecrire(join(CX, 'session_index.jsonl'), [{ id: 'cx-1', thread_name: 'Entraîner le robot balancier', updated_at: '2026-11-21T10:00:05Z' }]);
// Jacquard (archive brute) : un fil sur deux mois, un fil privé jamais lu.
const JA = join(BRUT, 'conversations', 'jacquard');
ecrire(join(JA, '2026', '10', 'fil-1.jsonl'), [{ id: 1, uid: 'j1', thread_id: 'fil-1', role: 'user', author: 'proprio', content: 'Prépare ma candidature chez RoboStart', created_at: '2026-10-31T20:00:00Z', fil: 'Candidature RoboStart', projet: 'candidatures' }]);
ecrire(join(JA, '2026', '11', 'fil-1.jsonl'), [{ id: 2, uid: 'j2', thread_id: 'fil-1', role: 'assistant', author: 'claude', model: 'opus', content: 'Lettre prête.', created_at: '2026-11-01T08:00:00Z', fil: 'Candidature RoboStart', projet: 'candidatures' }]);
ecrire(join(JA, '_prive', '2026', '11', 'fil-2.jsonl'), [{ id: 3, uid: 'p1', thread_id: 'fil-2', role: 'user', author: 'proprio', content: 'secret médical', created_at: '2026-11-02T08:00:00Z', fil: 'Privé' }]);

const sources = [
  { source: 'claude-code', chemin: join(HOME, '.claude', 'projects') },
  { source: 'codex', chemin: CX },
  { source: 'jacquard', chemin: JA, machine: null },
];
const ETAT = join(T, 'etat', 'synchro.json');
const maintenant = new Date('2026-11-26T12:00:00Z');

// ---- Premier passage ----
{
  const r = synchroniser({ brut: BRUT, machine: 'pc', sources, etatFichier: ETAT, maintenant, titres: bureau });
  vrai(r.sources.every(s => ['nouveau', 'mis-a-jour'].includes(s.statut)), `premier passage : ${r.sources.map(s => s.statut).join(', ')}`);
  const I = index();
  const s1 = I.get('claude-code/pc|sess-1111'), s2 = I.get('claude-code/pc|sess-2222'), sa = I.get('claude-code/pc|sess-1111:agent-abc');
  egal([s1.titre, s1.titre_origine], ['Configurer Sonarr', 'ai-title'], 'Claude Code : titre ai-title de la session');
  egal(s1.titre_source, 'nas — salut, configure sonarr pour les torrents manuels', 'Claude Code : titre d\'origine gardé (titre_source)');
  egal(s1.projet, 'nas', 'Claude Code : projet = dossier de travail');
  egal([s2.titre, s2.titre_origine, s2.lance_depuis], ['Suivi des conversations', 'bureau', 'fil-de-projet'], 'session Remote Control : titre de l\'appli de bureau, lancée depuis un fil de projet');
  egal([sa.parent_conv_id, sa.lance_depuis], ['claude-code/pc|sess-1111', 'sous-agent'], 'sous-agent rattaché à sa session (parent_conv_id)');
  vrai(sa.titre.startsWith('Sous-agent : '), 'sous-agent : titre parlant');
  const fil1 = jsonl(join(BRUT, 'conversations', s1.chemin));
  egal(fil1.find(m => m.id === 'a2')?.auteur, 'systeme', 'message <synthetic> : auteur système, pas un modèle');
  const cx = I.get('codex|cx-1');
  egal([cx.titre, cx.titre_origine, cx.projet], ['Entraîner le robot balancier', 'application', 'robot'], 'Codex : titre de session_index, projet');
  const fcx = jsonl(join(BRUT, 'conversations', cx.chemin));
  egal(fcx.filter(m => m.auteur === 'proprio').map(m => m.texte), ['entraîne le robot balancier avec PPO'], 'Codex : contexte injecté classé système, message de l’utilisateur gardé');
  vrai(fcx.some(m => m.role === 'tool' && m.texte.includes('python train.py')), 'Codex : appel d\'outil résumé');
  const j = I.get('jacquard|fil-1');
  egal([j.titre, j.nb_messages, j.projet], ['Candidature RoboStart', 2, 'jacquard/candidatures'], 'Jacquard : un fil sur deux mois normalisé, titre du fil');
  vrai(j.chemin.startsWith('jacquard/fils/'), 'Jacquard : fil normalisé dans jacquard/fils');
  vrai(!I.has('jacquard|fil-2'), 'Jacquard : _prive jamais lu');
  vrai(!existsSync(join(BRUT, 'conversations', 'claude-code', 'pc', 'exports')), 'synchro : aucune copie d\'export');
  const cap = jsonl(join(BRUT, 'logs', 'archives', 'captures.jsonl'));
  egal(cap.length, 3, 'journal des captures : une ligne par source');
}

// ---- Deuxième passage : rien n'a changé ----
const fichiersAvant = lister(join(BRUT, 'conversations')).filter(f => !f.includes('_index')).map(f => [f, statSync(f).size]);
{
  const r = synchroniser({ brut: BRUT, machine: 'pc', sources, etatFichier: ETAT, maintenant, titres: bureau });
  vrai(r.sources.every(s => s.statut === 'sans-nouveaute' && s.fichiers_changes === 0), 'second passage : rien relu, rien ajouté (idempotent)');
  egal(lister(join(BRUT, 'conversations')).filter(f => !f.includes('_index')).map(f => [f, statSync(f).size]), fichiersAvant, 'second passage : aucun fichier touché');
}

// ---- Session en cours : messages ajoutés ----
{
  ajouterL(S1, [base('sess-1111', 'user', { uuid: 'u3', timestamp: '2026-11-26T11:00:00.000Z', message: { role: 'user', content: 'et pour radarr ?' } })]);
  const avant = index().get('claude-code/pc|sess-1111');
  const r = synchroniser({ brut: BRUT, machine: 'pc', sources, etatFichier: ETAT, maintenant, titres: bureau });
  const cc = r.sources.find(s => s.source === 'claude-code');
  egal([cc.fichiers_changes, cc.messages_nouveaux], [1, 1], 'session en cours : seul le fichier changé est relu, un message ajouté');
  const apres = index().get('claude-code/pc|sess-1111');
  egal(apres.chemin, avant.chemin, 'session en cours : même fil (nom inchangé)');
  egal(jsonl(join(BRUT, 'conversations', apres.chemin)).filter(m => m.id === 'u3').length, 1, 'session en cours : message ajouté une seule fois');
  egal([apres.nb_messages, apres.fin], [avant.nb_messages + 1, '2026-11-26T11:00:00.000Z'], 'index : compteur et date de fin à jour');
}

// ---- Ancien import (titre « Session ») retitré sans toucher au fil ----
{
  const B2 = join(T, 'Brut-ancien');
  const S = join(T, 'ancien', 'projects', 'p', 'sess-old.jsonl');
  ecrire(S, [{ sessionId: 'sess-old', cwd: 'C:\\x\\Brumes', type: 'user', uuid: 'o1', timestamp: '2026-09-01T10:00:00Z', message: { role: 'user', content: 'yo, fais le plan du rapport de stage' } }]);
  importer(join(T, 'ancien', 'projects'), { brut: B2, machine: 'pc', maintenant });
  const f = join(B2, 'conversations', '_index', 'conversations.jsonl');
  const x = jsonl(f)[0];
  // Simule une ligne d'avant ce changement (sans champs d'enrichissement, titre de l'ancienne règle).
  appendFileSync(f, JSON.stringify({ dossier: x.dossier, source: x.source, id: x.id, titre: 'Brumes — Session', chemin: x.chemin, nb_messages: 1, nb_messages_proprio: 1, debut: x.debut, fin: x.fin }) + '\n');
  const filAvant = readFileSync(join(B2, 'conversations', x.chemin), 'utf8');
  const e = enrichirDepuisFils(B2);
  const y = jsonl(f).at(-1);
  egal([e.enrichies, y.titre, y.titre_origine, y.titre_source, y.projet], [1, 'Fais le plan du rapport de stage', 'heuristique', 'Brumes — Session', 'Brumes'], 'enrichissement depuis le fil : titre, origine, titre d\'origine, projet');
  egal(readFileSync(join(B2, 'conversations', x.chemin), 'utf8'), filAvant, 'enrichissement : le fil n\'est pas modifié');
  egal(enrichirDepuisFils(B2).enrichies, 0, 'enrichissement : idempotent');
  // Tâche horaire sans modèle : le titre à générer est seulement noté « à faire ».
  const af = noterTitresAFaire(B2);
  const fichierAF = join(B2, 'conversations', '_index', 'titres-a-faire.json');
  egal([af.a_faire, JSON.parse(readFileSync(fichierAF, 'utf8')).ids], [1, [x.id]], 'titres différés : noté à faire, sans modèle');
  // Titre par un « modèle local » (faux générateur) : rang plus haut, titre_source gardé.
  const gen = async () => 'Plan du rapport de stage M2'; gen.fournisseur = 'faux:modele';
  const t = await titrerParModele(B2, gen, { plafond: 5 });
  egal(noterTitresAFaire(B2).a_faire, 0, 'titres différés : plus rien à faire après le passage');
  const z = jsonl(f).at(-1);
  egal([t.titres, z.titre, z.titre_origine, z.titre_source], [1, 'Plan du rapport de stage M2', 'modele-local', 'Brumes — Session'], 'titre par modèle local, titre d\'origine gardé');
  egal(enrichirDepuisFils(B2).enrichies, 0, 'un titre du modèle n\'est pas écrasé par l\'heuristique');
}

// ---- Copies brutes ----
{
  const cb = join(BRUT, 'conversations', 'claude-code', 'pc', 'C--Users-M-Projets-nas');
  ecrire(join(cb, 'sess-1111.jsonl'), [{ copie: 'brute' }]);
  const r = indexerCopiesBrutes(BRUT);
  const l = jsonl(join(BRUT, 'conversations', '_index', 'copies-brutes.jsonl'));
  egal([r.nouvelles, l[0].doublon_de], [1, 'claude-code/pc|sess-1111'], 'copie brute indexée, doublon_de = conversation normalisée');
  egal(indexerCopiesBrutes(BRUT).nouvelles, 0, 'copies brutes : idempotent');
}

// ---- Recherche plein texte ----
{
  const DB = join(T, 'data', 'recherche.db');
  const r1 = mettreAJourRecherche(BRUT, DB);
  vrai(r1.messages_ajoutes > 5, `recherche : ${r1.messages_ajoutes} messages indexés`);
  egal(mettreAJourRecherche(BRUT, DB).messages_ajoutes, 0, 'recherche : mise à jour incrémentale (rien de nouveau)');
  const r = chercherConversations(DB, { requete: 'radarr' });
  egal(r.conversations.map(c => c.titre), ['Configurer Sonarr'], 'recherche : trouve la conversation et son titre');
  vrai(/#L\d+$/.test(r.conversations[0].extraits[0].source_ligne), 'recherche : source chemin#Lligne');
  egal(chercherConversations(DB, { requete: 'robot pytorch' }).conversations.length, 0, 'recherche : tous les mots requis');
  egal(chercherConversations(DB, { requete: 'entraine robot' }).conversations[0].source, 'codex', 'recherche : sans accents');
  egal(chercherConversations(DB, { requete: 'sonarr', auteur: 'proprio' }).conversations[0].extraits.every(e => e.auteur === 'proprio'), true, 'recherche : filtre auteur');
  egal(chercherConversations(DB, { requete: 'sonarr', source: 'codex' }).conversations.length, 0, 'recherche : filtre source');
  egal(chercherConversations(DB, { requete: 'candidature', periode: '2026-10' }).conversations.length, 1, 'recherche : filtre période (mois)');
  // Sujets privés (N3) : extraits et titres masqués par défaut ; tout_voir (routines suivi / extraire-faits) les montre.
  const masq = chercherConversations(DB, { requete: 'sonarr', prive: { mots: ['torrent'] } });
  vrai(masq.conversations[0].extraits.some(e => e.texte === '[extrait privé masqué]') && masq.extraits_prives_masques > 0, 'recherche : extrait touchant un sujet N3 masqué');
  vrai(!JSON.stringify(masq).toLowerCase().includes('torrent'), 'recherche : le mot privé n’apparaît nulle part dans la réponse');
  vrai(JSON.stringify(chercherConversations(DB, { requete: 'sonarr', prive: { mots: ['torrent'] }, tout_voir: true })).toLowerCase().includes('torrent'), 'recherche : tout_voir montre les extraits privés');
  egal(chercherConversations(DB, { requete: 'radarr', prive: { mots: ['sonarr'] } }).conversations[0].titre, '[titre privé masqué]', 'recherche : titre privé masqué');
  // Lecture d'un fil dans l'ordre (1/12, routines suivi et extraire-faits) : clé ou chemin, auteur, après une date, lignes.
  {
    const { lireConversation } = await import('../server/conversations-vue.mjs');
    const { DatabaseSync } = await import('node:sqlite');
    const dbc = new DatabaseSync(DB, { readOnly: true }); const cle = dbc.prepare("SELECT cle FROM convs WHERE titre = 'Configurer Sonarr'").get()?.cle; dbc.close();
    const tout = lireConversation(BRUT, DB, cle, {});
    vrai(tout.total >= 2 && tout.messages.every(m => Number.isInteger(m.ligne) && m.ligne > 1), 'lecture : messages dans l’ordre, chacun avec sa ligne du fichier');
    const mat = lireConversation(BRUT, DB, cle, { auteur: 'proprio' });
    vrai(mat.messages.length > 0 && mat.messages.every(m => m.auteur === 'proprio') && mat.total < tout.total, 'lecture : seulement les messages de l’utilisateur');
    const parChemin = lireConversation(BRUT, DB, join(BRUT, 'conversations', tout.fichier.replace(/^Brut\/conversations\//, '')), {});
    egal(parChemin.cle, cle, 'lecture : le chemin du fil sous Brut/conversations vaut sa clé');
    const dates = tout.messages.map(m => m.quand).filter(Boolean).sort();
    const apres = lireConversation(BRUT, DB, cle, { apres: dates[0] });
    vrai(apres.total < tout.total && apres.messages.every(m => !m.quand || m.quand > dates[0]), 'lecture : apres = seulement les messages plus récents');
    const page = lireConversation(BRUT, DB, cle, { limite: 1, decalage: 1 });
    vrai(page.messages.length === 1 && page.messages[0].n === 1 && page.total === tout.total, 'lecture : pages (decalage, limite)');
    const masqueL = lireConversation(BRUT, DB, cle, { prive: { mots: ['torrent'] } });
    vrai(!JSON.stringify(masqueL).toLowerCase().includes('torrent') && masqueL.prives_masques > 0, 'lecture : sujet privé (N3) masqué par défaut');
    vrai(JSON.stringify(lireConversation(BRUT, DB, cle, { prive: { mots: ['torrent'] }, tout_voir: true })).toLowerCase().includes('torrent'), 'lecture : tout_voir le montre (routines)');
    let horsBrut = null; try { lireConversation(BRUT, DB, '../../etc/passwd', {}); } catch (e) { horsBrut = e.code || e.message; }
    egal(horsBrut, 'INTROUVABLE', 'lecture : un chemin hors de l’index est introuvable');
    // Lignes d'un fichier de Brut (routine suivi : chemins et plages de lignes de sa consigne), sans script.
    const { lireLignesBrut } = await import('../server/conversations-vue.mjs');
    const fBrut = join(BRUT, 'conversations', tout.fichier.replace(/^Brut\/conversations\//, ''));
    const nLignes = readFileSync(fBrut, 'utf8').split('\n').filter(Boolean).length;
    const plage = lireLignesBrut(BRUT, fBrut, { de: 2, a: nLignes });
    vrai(plage.messages.length > 0 && plage.messages.every(m => m.ligne >= 2 && m.ligne <= nLignes && m.texte), 'lignes : la plage demandée, en messages lisibles avec leur ligne');
    vrai(lireLignesBrut(BRUT, fBrut, { de: 2, a: 2 }).messages.every(m => m.ligne === 2), 'lignes : une seule ligne');
    vrai(!JSON.stringify(lireLignesBrut(BRUT, fBrut, { prive: { mots: ['torrent'] } })).toLowerCase().includes('torrent'), 'lignes : privé (N3) masqué par défaut');
    vrai(JSON.stringify(lireLignesBrut(BRUT, fBrut, { prive: { mots: ['torrent'] }, tout_voir: true })).toLowerCase().includes('torrent'), 'lignes : tout_voir le montre (routines)');
    const priveF = join(BRUT, 'conversations', '_prive', 'x.jsonl'); mkdirSync(dirname(priveF), { recursive: true }); writeFileSync(priveF, '{"texte":"secret"}\n');
    let refus = null; try { lireLignesBrut(BRUT, priveF, {}); } catch (e) { refus = e.message; }
    vrai(/refusé/.test(refus || ''), 'lignes : _prive de Brut refusé');
    let refus2 = null; try { lireLignesBrut(BRUT, join(T, 'ailleurs.jsonl'), {}); } catch (e) { refus2 = e.code || e.message; }
    vrai(refus2 === 'INTROUVABLE' || /refusé/.test(refus2 || ''), 'lignes : fichier hors de Brut refusé');
    writeFileSync(join(T, 'ailleurs.jsonl'), '{"texte":"x"}\n'); let refus3 = null; try { lireLignesBrut(BRUT, join(T, 'ailleurs.jsonl'), {}); } catch (e) { refus3 = e.message; }
    vrai(/refusé/.test(refus3 || ''), 'lignes : fichier existant hors de Brut/conversations refusé');
  }
  {
    const B2 = join(T, 'Brut-prive'); cpSync(BRUT, B2, { recursive: true });
    const fi = join(B2, 'conversations', '_index', 'conversations.jsonl');
    writeFileSync(fi, jsonl(fi).map(x => JSON.stringify(x.source === 'codex' ? { ...x, prive: true } : x)).join('\n') + '\n');
    const DB2 = join(T, 'data', 'recherche-prive.db'); mettreAJourRecherche(B2, DB2);
    egal(chercherConversations(DB2, { requete: 'entraine robot' }).conversations.length, 0, 'recherche : fil marqué prive: true exclu de l’index');
    egal(chercherConversations(DB2, { requete: 'radarr' }).conversations.length, 1, 'recherche : les autres fils restent');
  }
  egal(chercherConversations(DB, { requete: 'secret médical' }).conversations.length, 0, 'recherche : fils privés absents');
  ajouterL(S1, [base('sess-1111', 'user', { uuid: 'u4', timestamp: '2026-11-26T11:30:00.000Z', message: { role: 'user', content: 'ajoute aussi prowlarr' } })]);
  synchroniser({ brut: BRUT, machine: 'pc', sources, etatFichier: ETAT, maintenant, titres: bureau });
  egal(mettreAJourRecherche(BRUT, DB).messages_ajoutes, 1, 'recherche : seul le message ajouté est indexé');
  egal(chercherConversations(DB, { requete: 'prowl*' }).conversations.length, 1, 'recherche : syntaxe FTS (préfixe)');
  egal(periodeDe('2026-11-01..2026-11-20').de, '2026-11-01', 'période : intervalle');
  vrai(periodeDe('7j', maintenant).de.startsWith('2026-11-19'), 'période : 7 derniers jours');
  egal(requeteFts('robot, balancier'), '"robot" "balancier"', 'requête : mots entre guillemets');
  // Fiche 7eee8d628da3 : « no such column: mères » (tiret ou deux-points dans une requête qui garde la syntaxe FTS).
  for (const q of ['"belle mère" OR grands-mères', 'mère OR -mères', 'a OR mères: x', 'c++ OR mères', 'NOT mères', 'mère AND (', '"abc', 'prowl* OR', 'AND OR']) {
    let ok = true, err = '';
    try { chercherConversations(DB, { requete: q }); } catch (e) { if (e.message !== 'requête vide') { ok = false; err = e.message; } }
    vrai(ok, `requête FTS « ${q} » : pas d'erreur SQL${err ? ` (${err})` : ''}`);
  }
  egal(requeteFts('"belle mère" OR grands-mères'), '"belle mère" OR "grands mères"', 'requête : mot à tiret entre guillemets avec la syntaxe FTS');
  egal(requeteFts('NOT mères OR'), '"mères"', 'requête : opérateurs en tête et en queue retirés');
  egal(requeteFts('prowl*'), '"prowl"*', 'requête : préfixe gardé');
  egal(chercherConversations(DB, { requete: 'prowlarr OR grands-mères' }).conversations.length, 1, 'recherche : mot à tiret + OR ne plante plus et trouve');
}

// ---- Santé ----
{
  const b = bilanSante(BRUT, { maintenant: new Date('2026-11-26T13:00:00Z') });
  vrai(b.alertes.length === 0, 'santé : captures récentes, aucune alerte');
  const tard = bilanSante(BRUT, { maintenant: new Date('2026-11-29T13:00:00Z') });
  vrai(tard.alertes.some(a => a.dossier === 'claude-code/pc' && /pas de capture depuis/.test(a.raison)), 'santé : alerte si plus de 48 h sans capture d\'une source active');
  vrai(tard.sources.find(s => s.dossier === 'claude-code/pc').titres.vrais >= 2, 'santé : titres comptés par sorte');
}

// ---- Extraction de nuit : exclusions, plafond, jamais selon la date de l'index ----
{
  const I = index();
  const ch = k => I.get(k).chemin;
  const tous = conversationsAExtraire(BRUT, { plafond: 50 });
  egal(tous.map(x => x.id).sort(), ['cx-1', 'fil-1', 'sess-1111', 'sess-2222'], 'extraction : tout ce qui n\'a pas été lu, sans sous-agents ni sessions sans l’utilisateur');
  // État d'une extraction précédente (faites ET sautées) + liste fixe (démo), avec ou sans préfixe Brut/conversations/.
  const ETX = join(T, 'data', 'extraction-nuit', 'etat.json');
  mkdirSync(dirname(ETX), { recursive: true });
  writeFileSync(ETX, JSON.stringify({ faites: { [ch('claude-code/pc|sess-1111')]: 'lot-001' }, sautees: { [`Brut/conversations/${ch('codex|cx-1')}`]: 'sans fait' } }));
  const exclus = filsDejaTraites([ETX, join(T, 'absent.json')], [`conversations/${ch('jacquard|fil-1')}`]);
  egal(exclus.size, 3, 'exclusions : faites + sautées + liste fixe, préfixes retirés, état absent ignoré');
  egal(conversationsAExtraire(BRUT, { plafond: 50, exclus }).map(x => x.id), ['sess-2222'], 'extraction : fils déjà traités (faits ou sautés) exclus');
  const avec = conversationsAExtraire(BRUT, { plafond: 50, exclus, saufApres: '2026-11-26T00:00:00Z' }).map(x => x.id).sort();
  egal(avec, ['sess-1111', 'sess-2222'], 'extraction : un fil déjà traité revient s\'il a reçu des messages après la date');
  // Plafond par nuit, le reste la nuit suivante.
  const nuit1 = conversationsAExtraire(BRUT, { plafond: 1, exclus, saufApres: '2026-11-26T00:00:00Z' });
  const vues = Object.fromEntries(nuit1.map(x => [`${x.dossier}|${x.id}`, x.nb_messages]));
  const nuit2 = conversationsAExtraire(BRUT, { plafond: 1, exclus, saufApres: '2026-11-26T00:00:00Z', dejaVues: vues });
  egal([nuit1.length, nuit2.length, nuit1[0].id !== nuit2[0].id], [1, 1, true], 'extraction : plafond par nuit, la suite la nuit suivante');
  for (const x of nuit2) vues[`${x.dossier}|${x.id}`] = x.nb_messages;
  egal(conversationsAExtraire(BRUT, { plafond: 50, exclus, saufApres: '2026-11-26T00:00:00Z', dejaVues: vues }).length, 0, 'extraction : tout lu, rien à refaire');
  // Une ligne d'index plus récente (titre changé) ne fait pas relire la conversation.
  const x = I.get('claude-code/pc|sess-2222');
  appendFileSync(join(BRUT, 'conversations', '_index', 'conversations.jsonl'), JSON.stringify({ ...x, titre: 'Nouveau titre', titre_origine: 'manuel', mis_a_jour: new Date().toISOString() }) + '\n');
  egal(conversationsAExtraire(BRUT, { plafond: 50, exclus, saufApres: '2026-11-26T00:00:00Z', dejaVues: vues }).length, 0, 'extraction : jamais selon la date de mise à jour de l\'index');
}

// ---- Routines : fréquences ----
{
  const n = { date: '2026-11-26', hm: '14:07', heure: '14', jourMois: 26, jour: 'jeudi' };
  egal(cleRoutine('toutes les heures', n), '2026-11-26T14', 'routine horaire : une clé par heure');
  egal(cleRoutine('toutes les heures :10', n), null, 'routine horaire : pas avant la minute prévue');
  egal(cleRoutine('le 1 10:00', n), '2026-11', 'routine mensuelle : une clé par mois');
  egal(cleRoutine('le 27 10:00', n), null, 'routine mensuelle : pas avant le jour prévu');
  egal(cleRoutine('tous les jours 02:30', n), '2026-11-26', 'routine quotidienne inchangée');
  egal(cleRoutine('jeudi 15:00', n), null, 'routine hebdomadaire : pas avant l\'heure');
}

// ---- Verrou ----
{
  const v = verrouIndex(join(T, 'v'));
  let refus = null; try { verrouIndex(join(T, 'v'), { delaiMs: 1500 }); } catch (e) { refus = e.message; }
  vrai(/occupé/.test(refus || ''), 'verrou : un second import attend puis renonce');
  v.liberer();
  verrouIndex(join(T, 'v'), { delaiMs: 100 }).liberer();
  vrai(true, 'verrou : libéré, repris');
}

// ---- Niveaux N1/N2/N3 (règle du 2026-11-26 : tout garder, le privé à part dans Suivi/_prive) ----
{
  const RACINE = join(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const { parse } = await import('yaml');
  const rs = parse(readFileSync(join(RACINE, 'config', 'routines.yaml'), 'utf8')).routines;
  for (const id of ['suivi', 'extraire-faits']) {
    const c = rs.find(r => r.id === id)?.consigne || '';
    vrai(/N1 = pro/.test(c) && /N3 = privé/.test(c) && /santé/.test(c) && /montants précis/.test(c), `routine ${id} : les trois niveaux sont définis`);
    vrai(/UNIQUEMENT dans Suivi\/_prive/.test(c) && /\[N1 libre\] ou \[N2 perso\]/.test(c) && /ranger_fait_prive/.test(c) && !/journal-prive/.test(c),`routine ${id} : N3 seulement dans _prive, N1/N2 préfixés`);
    vrai(/le niveau le plus haut/.test(c) && /jamais jeté/.test(c) && /faits privés rangés dans _prive/.test(c), `routine ${id} : doute → plus haut, rien jeté, N3 jamais cité`);
  }
  const sk = readFileSync(join(RACINE, '.agents', 'skills', 'extraire-faits-conversation', 'SKILL.md'), 'utf8');
  vrai(/ranger_fait_prive/.test(sk) && !/_prive\/journal-prive|_prive\/_propositions/.test(sk) && /\[N3 privé\]/.test(sk) && !/\[N[123]\]/.test(sk),'skill : faits N3 par ranger_fait_prive (03/12), plus de fichier N3 écrit à la main');
  vrai(!/## Santé\r?\n/.test(sk.split('2. **N3**')[0]), 'skill : plus de rubrique Santé dans le fichier N1/N2');
  const rm = readFileSync(join(RACINE, 'server', 'routines.mjs'), 'utf8');
  vrai(!/'_prive', '(_propositions|journal-prive)'/.test(rm) && (rm.match(/Faits N3 \(privés\) : l'outil ranger_fait_prive/g) || []).length === 2, 'routines : N3 par ranger_fait_prive pour les deux routines (03/12), plus de chemin _prive à écrire');
}

// ---- Filtres du privé (server/prive.mjs) ----
{
  const { sansN3, citeN3, compterNiveaux, detecteurN3, confPrive } = await import('../server/prive.mjs');
  const RACINE2 = join(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
  const prof = ['# Profil', '- [N1 libre] Ecole', '- [N3] ancien format caché', '- [N3 privé] nouveau format caché', 'avant <!-- N3 privé -->bloc caché<!-- /N3 privé --> après', '<!-- N3 -->', 'multi caché', '<!-- /N3 -->', 'fin'].join('\n');
  const p2 = sansN3(prof);
  vrai(!/caché/.test(p2) && /Ecole/.test(p2) && /avant\s+après/.test(p2) && /fin/.test(p2), 'profil : lignes [N3] / [N3 privé] et blocs N3 retirés, le reste gardé');
  egal(sansN3(null), null, 'profil : texte absent inchangé');
  vrai(citeN3('- [N3 privé] x') && citeN3('[N3] x') && citeN3('écrit dans /mnt/nas/Suivi/_prive/journal-prive/2026-11.md'), 'réponse : ligne N3 (deux formes) ou chemin dans _prive repérés');
  vrai(!citeN3('12 faits N1/N2 ajoutés, 3 faits privés rangés dans _prive'), 'réponse : la phrase convenue reste permise');
  egal((({ N1, N2, N3 }) => ({ N1, N2, N3 }))(compterNiveaux('- [N1 libre] a\n- [N1] b\n[N2 perso] c\n- [N3 privé] d')), { N1: 2, N2: 1, N3: 1 }, 'réponse : compte par niveau (deux formes)');
  egal(compterNiveaux('5 N1, 3 faits privés rangés dans _prive').N3, 3, 'réponse : N3 annoncé compté');
  const det = detecteurN3(confPrive(RACINE2));
  vrai(det.test('Mon Médecin a dit') && det.test('rdv-medecins-lundi') && det.test('il gagne 2 300 €') && det.test('mon salaire'), 'config/prive.yaml : santé, montants, accents et tirets');
  vrai(!det.test('Configurer Sonarr sur le NAS') && !det.test('entraîner le robot bipède') && !det.test('évaluation et déploiement de politiques'), 'config/prive.yaml : sujets ordinaires non masqués');
}

console.log(`\n${ok} vérifications réussies (dossier de test : ${T})`);
