// Vue « Récents » (30/11/2026) : états calculés, ordre, fils de l’utilisateur d'abord, sous-fils d'agents seulement s'ils
// attendent sa réponse ou ont échoué, règles d'accès (compte propriétaire, projets sensibles, archives).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createRecents, etatDuFil, finitParQuestion } from '../server/recents.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info)); } };
const NOW = Date.parse('2026-11-30T12:00:00Z');
const il_y_a = min => new Date(NOW - min * 60e3).toISOString();

// ---------- 1. État d'un fil (fonction pure) ----------
const A = (content, meta = {}, min = 5) => ({ content, meta, created_at: il_y_a(min) });
const fin = (min = 5) => ({ role: 'assistant', created_at: il_y_a(min) });
const e = f => etatDuFil({ maintenant: NOW, demandes: [], ...f });
check('travaille → En cours', e({ travaille: true, demandes: [{ type: 'choix', titre: 'x' }] }).etat === 'en_cours');
check('en file → En cours', e({ enFile: true }).etat === 'en_cours');
check('demande ouverte → Attend ta réponse, avec la question', (r => r.etat === 'attend' && r.question === 'Tu préfères A ou B ?' && /Choix/.test(r.detail))(e({ demandes: [{ type: 'choix', titre: 'Tu préfères A ou B ?' }], dernier: fin(), dernierAgent: A('ok') })));
check('accord en attente → Attend ta réponse (+n)', (r => r.etat === 'attend' && /Accord.*\(\+1\)/.test(r.detail))(e({ demandes: [{ type: 'permission', titre: 'rm' }, { type: 'envoi', titre: 'mail' }] })));
check('fin de tour sur une question → Attend ta réponse', (r => r.etat === 'attend' && /question/i.test(r.detail))(e({ dernier: fin(), dernierAgent: A('J’ai deux pistes.\n\nOn part sur la première ?') })));
check('question au milieu, pas à la fin → Fini', e({ dernier: fin(), dernierAgent: A('Pourquoi ? Parce que.\nC’est fait.') }).etat === 'fini');
check('un « ? » dans un bloc de code ne compte pas', !finitParQuestion('Voici :\n```\nx = a ? b : c?\n```\nTerminé.'));
check('tour en échec → En échec, relançable', (r => r.etat === 'echec' && r.relancer === 'fil')(e({ dernier: fin(), dernierAgent: A('⚠️ Aucun modèle n’a pu répondre.', { echec: true }) })));
check('tour interrompu → En échec « Interrompu »', (r => r.etat === 'echec' && r.detail === 'Interrompu avant la fin')(e({ dernier: fin(), dernierAgent: A('⏹ Interrompu (délai maximum)', { interrompu: 'delai' }) })));
check('arrêté par l’utilisateur (bouton Arrêter) → Fini « Arrêté par toi », pas un échec', (r => r.etat === 'fini' && /Arrêté/.test(r.detail))(e({ dernier: fin(), dernierAgent: A('Je commence…\n\n⏹ Interrompu.') })));
check('pas fini sans suite → Fini « Pas fini : à reprendre » (pas un échec, 01/12)', (r => r.etat === 'fini' && r.detail === 'Pas fini : à reprendre')(e({ dernier: fin(), dernierAgent: A('⏸ Pas fini', { fin: { statut: 'pas_fini' } }) })));
{ const oral = 'Deux versions.\n\nLaquelle tu préfères ?\n\nBilan : deux images produites.\nStatut : PAS FINI';
  check('question suivie d’une phrase, puis bilan « PAS FINI » → À toi (cas de l’oral anglais, 01/12)', e({ dernier: { role: 'assistant', created_at: new Date().toISOString() }, dernierAgent: A('Mon avis : la 2. Laquelle tu préfères ? Je fais ensuite toute la présentation dans ce style.\n\nBilan : deux images produites.\nStatut : PAS FINI', { fin: { statut: 'pas_fini' } }) }).etat === 'attend');
check('pas fini qui finit sur une question (avant le bilan) → À toi', e({ dernier: { role: 'assistant', created_at: new Date().toISOString() }, dernierAgent: A(oral, { fin: { statut: 'pas_fini' } }) }).etat === 'attend'); }
check('suite automatique récente → En cours « continue tout seul »', (r => r.etat === 'en_cours' && /continue/.test(r.detail))(e({ dernier: fin(2), dernierAgent: A('⏹ Interrompu', { interrompu: 'delai', suite_auto: true }, 2) })));
check('suite automatique vieille de 2 h → plus « en cours »', e({ dernier: fin(120), dernierAgent: A('⏹ Interrompu', { interrompu: 'delai', suite_auto: true }, 120) }).etat === 'echec');
check('message de l’utilisateur sans réponse depuis 10 min → En échec « Sans réponse »', (r => r.etat === 'echec' && r.relancer === 'fil')(e({ dernier: { role: 'user', created_at: il_y_a(10) }, dernierAgent: A('ok', {}, 30) })));
check('avis rangé par Jacquard dans le fil (auteur « jacquard ») : pas « Sans réponse »', e({ auteur: 'proprio', dernier: { role: 'user', author: 'jacquard', created_at: il_y_a(60) }, dernierAgent: A('ok', {}, 90) }).etat === 'fini');
check('… message de l’utilisateur sans réponse, lui : « Sans réponse »', e({ auteur: 'proprio', dernier: { role: 'user', author: 'proprio', created_at: il_y_a(60) }, dernierAgent: A('ok', {}, 90) }).detail === 'Sans réponse');
check('… mais tout juste envoyé : pas encore un échec', e({ dernier: { role: 'user', created_at: il_y_a(0.5) }, dernierAgent: A('ok', {}, 30) }).etat !== 'echec');
check('tâche bloquée → Attend ta réponse', e({ tache: { etat: 'bloque' }, dernier: fin(), dernierAgent: A('bloqué') }).etat === 'attend');
check('tâche arrêtée (alerte) → En échec, relance de la tâche', (r => r.etat === 'echec' && r.relancer === 'tache')(e({ tache: { etat: 'alerte' }, dernier: fin(), dernierAgent: A('x') })));
check('fil en pause (filet) → Attend ta réponse', e({ etatFil: 'pause_filet', dernier: fin(), dernierAgent: A('pause') }).etat === 'attend');
check('réponse ordinaire → Fini', e({ dernier: fin(), dernierAgent: A('C’est fait, les tests passent.') }).etat === 'fini');

// ---------- 2. Liste réelle (base de test) ----------
const db = openDb(join(mkdtempSync(join(tmpdir(), 'jacquard-recents-')), 'jacquard.db'));
const R = db.raw;
db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte', cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT)`);
R.prepare(`UPDATE projects SET owner_id = 'proprio' WHERE id = 'jacquard'`).run();
const proj = (name, o = {}) => { const p = db.createProject({ name, parent_id: o.parent || 'jacquard', sensible: !!o.sensible }); R.prepare('UPDATE projects SET owner_id = ? WHERE id = ?').run(o.owner || 'proprio', p.id); return p; };
const pA = proj('Robotique'), pS = proj('Santé', { sensible: true }), pSS = proj('Sous-santé', { parent: pS.id }), pX = proj('Projet d’un autre', { owner: 'autre' }), pArch = proj('Vieux');
R.prepare('UPDATE projects SET archive = 1 WHERE id = ?').run(pArch.id);
let horloge = 0;
const msg = (t, role, author, content, min, meta = null) => { const m = db.addMessage({ thread_id: t.id, role, author, content, meta }); R.prepare('UPDATE messages SET created_at = ? WHERE id = ?').run(il_y_a(min), m.id); R.prepare('UPDATE threads SET updated_at = ? WHERE id = ?').run(il_y_a(min), t.id); return m; };
const fil = (pid, titre, { parent = null } = {}) => { const t = db.createThread({ project_id: pid, title: titre }); if (parent) R.prepare('UPDATE threads SET parent_thread_id = ? WHERE id = ?').run(parent.id, t.id); return t; };
const conv = (pid, titre, min, rep = 'C’est fait.', o = {}) => { const t = fil(pid, titre, o); msg(t, 'user', o.auteur || 'proprio', 'demande', min + 1); msg(t, 'assistant', 'jacquard', rep, min, o.meta || null); return t; };

const direct = conv('jacquard', 'Fil direct récent', 1);
const question = conv(pA.id, 'Choisir le moteur', 3, 'Deux options.\nTu veux la A ou la B ?');
const enEchec = conv(pA.id, 'Compiler le firmware', 4, '⚠️ Aucun modèle n’a pu répondre.', { meta: { echec: true } });
const travaille = conv(pA.id, 'Analyse longue', 6);
const agentFini = conv(pA.id, 'Sous-fil d’agent fini', 2, 'Résultat : ok.', { parent: question, auteur: 'fil:' + question.id });
const agentAttend = conv(pA.id, 'Sous-fil d’agent qui demande', 7, 'Je prépare.', { parent: question, auteur: 'fil:' + question.id });
const agentEchec = conv(pA.id, 'Sous-fil d’agent en échec', 8, '⚠️ Erreur (claude)', { parent: direct, auteur: 'jacquard', meta: { echec: true } });
const sensible = conv(pSS.id, 'Rendez-vous médecin', 9, 'Tu confirmes mardi ?');
const sensibleDemande = conv(pS.id, 'Ordonnance', 10, 'Je regarde.');
const autre = conv(pX.id, 'Fil de l’autre compte', 0.5, 'Tu veux ?', { auteur: 'autre' });
const archive = conv(pA.id, 'Fil archivé', 0.2); R.prepare('UPDATE threads SET archive = 1 WHERE id = ?').run(archive.id);
const dansArchive = conv(pArch.id, 'Fil d’un projet archivé', 0.3, 'Une question ?');
const pilote = db.coordinatorThread(pA.id); // jamais utilisé : absent
const vieux = []; for (let i = 0; i < 20; i++) vieux.push(conv(pA.id, `Ancien fil ${i}`, 60 + i * 30));
const vieilleQuestion = conv(pA.id, 'Vieille demande d’accord', 3 * 24 * 60);
const demande = (t, type, titre) => R.prepare(`INSERT INTO demandes(cle, type, owner, project_id, thread_id, titre, cree_le) VALUES (?, ?, 'proprio', ?, ?, ?, ?)`).run(`${type}:${t.id}`, type, t.project_id, t.id, titre, il_y_a(5));
demande(agentAttend, 'choix', 'Quelle carte moteur ?');
demande(sensibleDemande, 'question', 'Quel est ton traitement actuel ?');
demande(vieilleQuestion, 'permission', 'Supprimer le dossier build');

const runner = { running: new Map([[travaille.id, {}]]), attenteDe: () => [] };
const RC = createRecents({ db, runner, orchestration: { enFile: () => [] } });
const mien = pid => db.getProject(pid)?.owner_id === 'proprio';
const L = RC.lister(mien, { auteur: 'proprio', limite: 15, maintenant: NOW });
const par = id => L.fils.find(f => f.id === id);
const etats = L.fils.map(f => f.etat);

check('fil direct de l’utilisateur : présent, Fini', par(direct.id)?.etat === 'fini');
check('fin de tour sur une question : Attend ta réponse', par(question.id)?.etat === 'attend', par(question.id));
check('fil en échec : En échec, avec Relancer', par(enEchec.id)?.etat === 'echec' && par(enEchec.id)?.relancer === 'fil');
check('fil qui travaille (runner.running) : En cours', par(travaille.id)?.etat === 'en_cours');
check('sous-fil d’agent fini : PAS dans la liste (demande de l’utilisateur : plus simple)', !par(agentFini.id));
check('sous-fil d’agent avec une demande ouverte : présent, Attend ta réponse, rattaché à son parent', (f => f?.etat === 'attend' && f.sous_fil && f.parent?.id === question.id && !f.de_proprio && f.question === 'Quelle carte moteur ?')(par(agentAttend.id)), par(agentAttend.id));
check('sous-fil d’agent en échec récent : présent, En échec, parent = fil direct', (f => f?.etat === 'echec' && f.parent?.titre === 'Fil direct récent')(par(agentEchec.id)));
check('projet sensible (sous-projet) : listé pour son propriétaire, marqué, SANS le texte de la question', (f => f?.etat === 'attend' && f.sensible && f.prive && !f.question)(par(sensible.id)), par(sensible.id));
check('demande ouverte dans un projet sensible : sans extrait', (f => f?.etat === 'attend' && !f.question && /Question/.test(f.detail))(par(sensibleDemande.id)), par(sensibleDemande.id));
check('projet d’un autre compte : invisible', !par(autre.id));
check('fil archivé et fil d’un projet archivé : absents', !par(archive.id) && !par(dansArchive.id));
check('Pilote jamais utilisé : absent', !par(pilote.id));
check('vieille demande d’accord (3 jours, hors des 15 derniers) : quand même en tête', par(vieilleQuestion.id)?.etat === 'attend');
{ const dates = L.fils.map(f => String(f.activite));
  check('ordre de la barre : chronologique, le plus récent en haut (01/12, plus par état)', dates.join(',') === [...dates].sort().reverse().join(','), dates); }
const attendIds = L.fils.filter(f => f.etat === 'attend').map(f => f.id);
check('dans un groupe : le plus récent d’abord', attendIds[0] === question.id && attendIds.at(-1) === vieilleQuestion.id, L.fils.filter(f => f.etat === 'attend').map(f => f.titre));
check('15 conversations de l’utilisateur au plus (+ ce qui attend ou a échoué)', L.fils.filter(f => f.de_proprio).length <= 16 && L.fils.filter(f => f.etat === 'fini').length <= 15, L.fils.length);
check('les anciens fils au-delà des 15 : absents', !par(vieux.at(-1).id));
check('compteurs par état', L.compteurs.attend === 5 && L.compteurs.en_cours === 1, L.compteurs);

// « Tout voir »
const T = RC.lister(mien, { auteur: 'proprio', tout: true, limite: 100, maintenant: NOW });
check('Tout voir : les 20 anciens fils y sont', vieux.every(v => T.fils.some(f => f.id === v.id)), T.total);
check('Tout voir : toujours pas le sous-fil d’agent fini par défaut', !T.fils.some(f => f.id === agentFini.id));
const TA = RC.lister(mien, { auteur: 'proprio', tout: true, agents: true, limite: 100, maintenant: NOW });
check('Tout voir + « fils des agents » : le sous-fil d’agent fini apparaît', TA.fils.some(f => f.id === agentFini.id));
const TQ = RC.lister(mien, { auteur: 'proprio', tout: true, q: 'firmware', maintenant: NOW });
check('recherche par titre', TQ.fils.length === 1 && TQ.fils[0].id === enEchec.id, TQ.fils.map(f => f.titre));
const TP = RC.lister(mien, { auteur: 'proprio', tout: true, q: 'robotique', limite: 200, maintenant: NOW });
check('recherche par nom de projet', TP.fils.length > 20 && TP.fils.every(f => f.projet === 'Robotique'), TP.total);
const TE = RC.lister(mien, { auteur: 'proprio', tout: true, etat: 'echec', maintenant: NOW });
check('filtre d’état « En échec »', TE.fils.length === 2 && TE.fils.every(f => f.etat === 'echec'), TE.fils.map(f => f.titre));
const TPg = RC.lister(mien, { auteur: 'proprio', tout: true, limite: 5, decalage: 5, maintenant: NOW });
check('pagination', TPg.fils.length === 5 && TPg.total > 10);
const Autre = RC.lister(pid => db.getProject(pid)?.owner_id === 'autre', { auteur: 'autre', tout: true, maintenant: NOW });
check('l’autre compte ne voit que son fil', Autre.fils.length === 1 && Autre.fils[0].id === autre.id && Autre.fils[0].etat === 'attend', Autre.fils.map(f => f.titre));

// Sans lire l'historique : on compte les requêtes sur messages, bornées par le nombre de fils (pas par les messages).
for (let i = 0; i < 300; i++) msg(direct, i % 2 ? 'assistant' : 'user', i % 2 ? 'jacquard' : 'proprio', 'x'.repeat(50), 0.9 - i / 1000);
const t0 = performance.now(); RC.lister(mien, { auteur: 'proprio', maintenant: NOW }); const ms = performance.now() - t0;
check(`liste calculée vite malgré un long fil (${ms.toFixed(1)} ms)`, ms < 300);

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
