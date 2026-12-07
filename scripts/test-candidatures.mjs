// #125 : module Candidatures (server/candidatures.mjs) : données N2 dans Suivi/candidatures, ni secret ni montant,
// relance proposée après N jours par un geste dans « En attente de toi » (jamais d'envoi), gabarits « candidature » réutilisés.
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDb } from '../server/db.mjs';
import { createAttente } from '../server/attente.mjs';
import { createCandidatures, createRoutesCandidatures, validerCandidature, etatRelance, refusN2, consignePreparer, ETATS } from '../server/candidatures.mjs';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info)?.slice(0, 500)); } };
const RACINE = resolve(import.meta.dirname, '..');

// 1. Validation (pure).
check('Entreprise obligatoire', validerCandidature({ poste: 'x' }, { creation: true }).error);
check('Création : état « à envoyer » par défaut, sans date', (() => { const v = validerCandidature({ entreprise: 'Michelin' }, { creation: true }).valeurs; return v.etat === 'a_envoyer' && v.date === null; })());
check('Création « envoyée » sans date : aujourd’hui', validerCandidature({ entreprise: 'A', etat: 'envoyee' }, { creation: true, aujourdhui: '2026-12-01' }).valeurs.date === '2026-12-01');
check('État inconnu refusé', validerCandidature({ entreprise: 'A', etat: 'gagnee' }, { creation: true }).error);
check('Lien : https seulement', validerCandidature({ entreprise: 'A', lien: 'javascript:alert(1)' }, { creation: true }).error && !validerCandidature({ entreprise: 'A', lien: 'https://jobs.exemple/42' }, { creation: true }).error);
check('Date : AAAA-MM-JJ', validerCandidature({ entreprise: 'A', date: '01/12/2026' }, { creation: true }).error);
check('Montant refusé (salaire = N3)', /montant/.test(validerCandidature({ entreprise: 'A', notes: 'prétentions 45k brut' }, { creation: true }).error || '') && /montant/.test(refusN2('notes', 'salaire 3 200 €') || ''));
check('Secret refusé', /secret/.test(validerCandidature({ entreprise: 'A', notes: 'clé sk\u002dant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }, { creation: true }).error || ''));
check('Documents : chemin absolu ou lien', validerCandidature({ entreprise: 'A', documents: [{ nom: 'CV', chemin: 'cv.pdf' }] }, { creation: true }).error && validerCandidature({ entreprise: 'A', documents: [{ nom: 'CV', chemin: '/mnt/nas/Travail/CV/2026/cv-v8.pdf' }] }, { creation: true }).valeurs.documents.length === 1);
check('Textes ordinaires acceptés (TP, années, bac+5)', !validerCandidature({ entreprise: 'RoboStart', poste: 'Stage robotique 6 mois 2027', notes: 'Bac+5, TP4 M2 cité' }, { creation: true }).error);

// 2. Relance due (pure).
const R = { relance_jours: 10, relances_max: 1 };
check('Envoyée il y a 9 jours : pas encore due', !etatRelance({ etat: 'envoyee', date: '2026-11-22' }, '2026-12-01', R).due);
check('Envoyée il y a 10 jours : due', etatRelance({ etat: 'envoyee', date: '2026-11-21' }, '2026-12-01', R).due && etatRelance({ etat: 'envoyee', date: '2026-11-21' }, '2026-12-01', R).jours === 10);
check('Déjà relancée une fois (max 1) : plus de relance', !etatRelance({ etat: 'relancee', date: '2026-10-01', relances: [{ date: '2026-10-15' }] }, '2026-12-01', R).due);
check('Max 2 : seconde relance comptée depuis la première', etatRelance({ etat: 'relancee', date: '2026-10-01', relances: [{ date: '2026-11-20' }] }, '2026-12-01', { relance_jours: 10, relances_max: 2 }).due);
check('Entretien, refus, à envoyer : jamais de relance', ['entretien', 'refus', 'a_envoyer', 'acceptee', 'abandonnee'].every(e => !etatRelance({ etat: e, date: '2026-01-01' }, '2026-12-01', R).due));
check('Prochaine relance calculée', etatRelance({ etat: 'envoyee', date: '2026-11-25' }, '2026-12-01', R).prochaine === '2026-12-05');

// 3. Stockage dans Suivi + En attente réel (table demandes).
const d = mkdtempSync(join(tmpdir(), 'jacquard-candidatures-'));
const db = openDb(join(d, 'jacquard.db'));
// Table des demandes comme server/index.mjs la crée (même schéma, colonnes ajoutées comprises).
db.raw.exec(`CREATE TABLE IF NOT EXISTS demandes (id INTEGER PRIMARY KEY AUTOINCREMENT, cle TEXT UNIQUE, type TEXT NOT NULL, owner TEXT, project_id TEXT, thread_id TEXT,
  priorite TEXT NOT NULL DEFAULT 'normale', titre TEXT NOT NULL, detail TEXT, options TEXT, recommandation TEXT, statut TEXT NOT NULL DEFAULT 'ouverte',
  cree_le TEXT NOT NULL, reponse TEXT, repondu_le TEXT, vivante INTEGER NOT NULL DEFAULT 1, par_appareil TEXT)`);
const ouvertesRelancer = () => db.raw.prepare(`SELECT titre, detail FROM demandes WHERE statut = 'ouverte' AND titre LIKE 'Relancer %'`).all();
const evts = [];
const runner = { emit: e => evts.push(e), logActivity: () => {} };
const attente = createAttente({ db, runner, dataDir: d, auto: () => false });
let jour = '2026-11-20';
const suivi = join(d, 'Suivi', 'candidatures');
const C = createCandidatures({ dossier: () => suivi, reglages: () => ({ relance_jours: 10 }), attente, aujourdhui: () => jour });
const a = C.ajouter({ entreprise: 'RoboStart', poste: 'Stage robotique', etat: 'envoyee', lien: 'https://jobs.exemple/w', documents: [{ nom: 'CV', chemin: '/mnt/nas/Travail/CV/2026/cv-v8.pdf' }] }).candidature;
const b = C.ajouter({ entreprise: 'Pollen Robotics', poste: 'Alternance' }).candidature;
check('Ajout : ids 1 et 2, niveau N2', a.id === 1 && b.id === 2 && a.niveau === 'N2');
const fichier = JSON.parse(readFileSync(join(suivi, 'candidatures.json'), 'utf8'));
check('Fichier Suivi/candidatures/candidatures.json marqué N2', fichier.niveau === 'N2' && fichier.candidatures.length === 2);
check('LISEZMOI.md et journal (ajout seul) écrits', existsSync(join(suivi, 'LISEZMOI.md')) && readFileSync(join(suivi, 'candidatures-journal.jsonl'), 'utf8').trim().split('\n').length === 2);
check('Montant refusé à la modification, rien écrit', C.modifier(1, { notes: 'salaire 2000 euros' }).error && !/euros/.test(readFileSync(join(suivi, 'candidatures.json'), 'utf8')));
check('Modification : état et notes', C.modifier(2, { etat: 'envoyee', notes: 'via le salon' }).candidature.etat === 'envoyee' && C.une(2).date === '2026-11-20');
check('Introuvable : 404', C.modifier(99, { notes: 'x' }).code === 404);

check('Rien de dû le jour même', C.verifierRelances().proposees.length === 0);
jour = '2026-12-01';
const r1 = C.verifierRelances();
check('11 jours plus tard : 2 relances proposées dans En attente', r1.proposees.length === 2, r1);
const txt = JSON.stringify(ouvertesRelancer());
check('Gestes « Relancer RoboStart… » et « Relancer Pollen… » avec lien #/candidatures/<id>', /Relancer RoboStart \(Stage robotique\) : sans réponse depuis 11 jours/.test(txt) && /Relancer Pollen Robotics/.test(txt) && /#\/candidatures\/1/.test(txt), txt.slice(0, 600));
check('Le geste dit que Jacquard n’envoie rien', /n'envoie rien/.test(txt));
check('Aucun envoi : pas de table envois touchée, pas d’événement d’envoi', !evts.some(e => /envoi/.test(e.type)));
check('Deuxième vérification : pas de doublon', C.verifierRelances().proposees.length === 0 && ouvertesRelancer().length === 2);
const q1 = C.une(1).relance_proposee;
check('Candidature : numéro du geste noté (Qn)', /^Q\d+$/.test(q1?.numero || ''), q1);
const rel = C.noterRelance(1, { note: 'mail court' }).candidature;
check('Relance faite : notée, état « relancée », plus due', rel.etat === 'relancee' && rel.relances.length === 1 && !rel.relance.due);
check('Relance faite : le geste se coche dans En attente', !/Relancer RoboStart/.test(JSON.stringify(ouvertesRelancer())));
C.modifier(2, { etat: 'entretien' });
check('Passage en entretien : le geste « Relancer Pollen » est écarté', !/Relancer Pollen/.test(JSON.stringify(ouvertesRelancer())));
check('Liste : tri, champs calculés', C.lister().length === 2 && C.lister({ etat: 'entretien' }).length === 1 && C.lister({ q: 'robost' })[0].id === 1);

// 4. Gabarits réutilisés.
const cons = consignePreparer(C.une(1), 'lettre');
check('Préparer : skill « candidature », gabarit « candidature », jamais d’envoi', /skill « candidature »/.test(cons) && /gabarit « candidature »/.test(cons) && /N’envoie rien/.test(cons) && /cv-v8\.pdf/.test(cons));
check('La skill intégrée et le gabarit existent bien', existsSync(join(RACINE, 'plugin', 'skills', 'candidature', 'SKILL.md')) && existsSync(join(RACINE, 'config', 'gabarits', 'candidature.yaml')));
check('États : 7 états nommés', Object.keys(ETATS).length === 7);

// 5. Routes : compte principal seulement.
const sortie = [];
const json = (res, code, o) => sortie.push({ code, o });
const routes = createRoutesCandidatures({ store: () => C, json, readBody: async r => r.corps || {} });
const appel = async (method, chemin, U = { id: 'proprio' }, corps = null) => { sortie.length = 0; await routes({ method, corps }, {}, new URL(`http://x${chemin}`), U); return sortie[0]; };
check('Autre compte : 403', (await appel('GET', '/api/candidatures', { id: 'invite' })).code === 403);
check('Sans session : 403', (await appel('GET', '/api/candidatures', null)).code === 403);
const g = await appel('GET', '/api/candidatures');
check('GET liste : candidatures, états, réglages, N2', g.code === 200 && g.o.candidatures.length === 2 && g.o.niveau === 'N2' && g.o.reglages.relance_jours === 10);
check('POST : ajout ; erreur claire si montant', (await appel('POST', '/api/candidatures', undefined, { entreprise: 'Inria' })).code === 200 && (await appel('POST', '/api/candidatures', undefined, { entreprise: 'X', notes: '1 500 €' })).code === 400);
check('POST preparer', /Inria/.test((await appel('POST', '/api/candidatures/3/preparer', undefined, { quoi: 'lettre' })).o.consigne));
check('Route inconnue sous /api/candidatures : 404 ; autre chemin : pas pour moi', (await appel('DELETE', '/api/candidatures/1')).code === 404 && await routes({ method: 'GET' }, {}, new URL('http://x/api/autre'), { id: 'proprio' }) === false);

// 6. Branchement.
const index = readFileSync(join(RACINE, 'server', 'index.mjs'), 'utf8'), app = readFileSync(join(RACINE, 'web', 'app.js'), 'utf8'), html = readFileSync(join(RACINE, 'web', 'index.html'), 'utf8');
check('index.mjs : routes et vérification horaire des relances', /createRoutesCandidatures/.test(index) && /routesCandidatures\(req, res, url, U\)/.test(index) && /verifierRelances\(\)/.test(index));
check('index.mjs : données dans Suivi/candidatures (repli data/ sans Suivi)', /join\(abs\(conf\.suivi\), 'candidatures'\)/.test(index));
check('Interface : route #/candidatures, vue web/candidatures.js, bouton de navigation', /special: 'candidatures'/.test(app) && /import\('\/candidatures\.js'\)/.test(app) && /data-nav="candidatures"/.test(html));

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
