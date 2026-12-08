// Revue de la semaine du module « Skills et rôles » (08/12, correctif) : vrais usages des rôles (principal / pilote,
// lancer_fil avec rôle, rôle permanent, sous-agents), éléments récents ignorés (< 30 jours), jamais « 999 jours », notes en
// entiers et en « avis », 2e modèle qui reçoit le texte (rien à juger → rien demandé, socle protégé), bloc replié « Revue de
// la semaine » séparé de « À relire », nettoyage des faux signalements déjà en base. Usage : node scripts/test-revue-hebdo-skills.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createCompetences } from '../server/competences.mjs';
import { createRolesFils } from '../server/roles.mjs';
import { createClassement } from '../server/classement.mjs';
import { createSkillsModule, ROLES_SOCLE, RELECTURE_MAX } from '../server/skills-module.mjs';
import { revueHtml } from '../web/skills.js';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-revue-hebdo-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i : JSON.stringify(i).slice(0, 600)); } };
const JOUR = 864e5;

try {
  const db = openDb(join(dir, 'u.db'));
  const competences = createCompetences({ root: ROOT, dataDir: dir, db });
  const roles = createRolesFils({ db, root: ROOT, etats: competences.etats });
  db.raw.exec(`CREATE TABLE IF NOT EXISTS roles_permanents (role TEXT PRIMARY KEY, project_id TEXT NOT NULL, thread_id TEXT, cree_le TEXT NOT NULL)`);
  const debut = Date.now();
  let t = debut + 60 * JOUR; // la revue tourne deux mois après la création des éléments de l'essai
  const classement = createClassement({ db, maintenant: () => t });
  const tous = roles.tous(null, { toutes: true }).roles.map(r => r.id);
  check('Rôles de l’essai présents (jacquard-principal, juge-visuel, codeur, testeur)', ['jacquard-principal', 'juge-visuel', 'codeur', 'testeur'].every(x => tous.includes(x)), tous);

  // Âges : tout est ancien (90 jours), sauf juge-visuel (ajouté hier) et la skill « toute-neuve ».
  const dateDe = (type, x) => (type === 'role' && x.nom === 'juge-visuel') || (type === 'skill' && x.nom === 'toute-neuve') ? new Date(t - JOUR).toISOString() : new Date(t - 90 * JOUR).toISOString();
  const demandes = [];
  const vivants = { demander: async (sys, texte) => { demandes.push({ sys, texte }); return { texte: 'À accepter : utile.', modele: 'essai' }; } };

  // ---------------- Nettoyage des faux signalements déjà en base
  const mod0 = createSkillsModule({ db, competences, roles, classement, automatique: false, rng: () => 1, maintenant: () => t, dateDe });
  const ins = (o) => Number(db.raw.prepare(`INSERT INTO skills_relire(type, nom, genre, titre, raison, contenu, recommandation, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(o.type, o.nom, o.genre, o.titre || o.nom, o.raison || '', o.contenu ? JSON.stringify(o.contenu) : null, o.recommandation || null, new Date(t).toISOString()).lastInsertRowid);
  const faux = ins({ type: 'role', nom: 'jacquard-principal', genre: 'revue', raison: 'jamais utilisée depuis 999 jours : à garder, préciser ou désactiver', recommandation: 'Je recommande de le désactiver.' });
  const aveugle = ins({ type: 'skill', nom: 'x-importee', genre: 'mise-a-jour', raison: 'la source a changé', contenu: { corps: 'Méthode.' }, recommandation: 'Collez-moi le texte de la skill pour que je puisse juger.' });
  const bon = ins({ type: 'skill', nom: 'y-importee', genre: 'mise-a-jour', raison: 'la source a changé', contenu: { corps: 'Méthode.' }, recommandation: 'À accepter : claire et sans risque.' });
  db.raw.prepare(`DELETE FROM skills_module_etat WHERE k = 'nettoyage_revue_0812'`).run();
  const mod = createSkillsModule({ db, competences, roles, classement, automatique: false, rng: () => 1, maintenant: () => t, dateDe, vivants, reglages: () => ({ revue_max: 200 }),
    ameliorer: async o => ({ corps: `${o.corps}\n\nÉtape ajoutée : vérifier les sources.` }) });
  const lig = id => db.raw.prepare(`SELECT * FROM skills_relire WHERE id = ?`).get(id);
  check('Nettoyage : le faux « 999 jours » est retiré (sans compter comme tranché)', lig(faux).statut === 'retire' && !lig(faux).decide_le, lig(faux));
  check('Nettoyage : l’avis « à l’aveugle » est effacé pour être refait, un vrai avis est gardé', lig(aveugle).recommandation === null && /claire/.test(lig(bon).recommandation || ''));
  db.raw.prepare(`UPDATE skills_relire SET statut = 'refuse', decide_le = ? WHERE id IN (?, ?)`).run(new Date(t).toISOString(), aveugle, bon); // hors de la suite
  void mod0;

  // ---------------- Vrais usages des rôles
  const racine = db.raw.prepare(`SELECT id FROM projects WHERE kind = 'racine'`).get().id;
  const proj = db.createProject({ name: 'Projet essai', niveau: 'edition' });
  const principal = db.createThread({ project_id: racine, title: 'Conversation principale', kind: 'coordinateur' });
  const filCodeur = db.createThread({ project_id: proj.id, title: 'Fil codeur' });
  const filAudit = db.createThread({ project_id: proj.id, title: 'Auditeur' });
  roles.attribuer(filCodeur.id, 'codeur');
  db.raw.prepare(`INSERT INTO roles_permanents(role, project_id, thread_id, cree_le) VALUES ('auditeur', ?, ?, ?)`).run(proj.id, filAudit.id, new Date(debut).toISOString());
  check('Usage réel : rôle du principal (conversation principale)', mod.usagesRole('jacquard-principal').n >= 1, mod.usagesRole('jacquard-principal'));
  check('Usage réel : rôle donné par lancer_fil', mod.usagesRole('codeur').n >= 1, mod.usagesRole('codeur'));
  check('Usage réel : rôle permanent d’un projet (auditeur)', mod.usagesRole('auditeur').n >= 1);
  check('Sans usage : un rôle jamais pris compte 0', mod.usagesRole('dev-unreal').n === 0 && !mod.usagesRole('dev-unreal').dernier, mod.usagesRole('dev-unreal'));
  // Enregistrement au fil de l'eau : tour du créneau principal et sous-agent nommé comme un rôle.
  classement.brancher({ roleCreneau: th => (th.id === principal.id ? 'jacquard-principal' : null), estRole: id => tous.includes(id) });
  classement.observer({ type: 'message', thread_id: principal.id, message: { role: 'assistant', author: 'claude', model: 'opus', content: 'ok' } });
  classement.observer({ type: 'tool', thread_id: principal.id, tool: { id: 'a1', name: 'Agent', input: { subagent_type: 'testeur', description: 'tests' } } });
  classement.observer({ type: 'tool', thread_id: principal.id, tool: { id: 'a2', name: 'Agent', input: { subagent_type: 'general-purpose' } } });
  const ur = db.raw.prepare(`SELECT candidat, source FROM classement_usages WHERE categorie = 'role'`).all();
  check('Classement : un tour du principal compte pour son rôle', ur.some(u => u.candidat === 'jacquard-principal' && u.source === 'tour'), ur);
  check('Classement : un sous-agent nommé comme un rôle compte (et pas general-purpose)', ur.some(u => u.candidat === 'testeur' && u.source === 'sous-agent') && !ur.some(u => u.candidat === 'general-purpose'), ur);
  const mo = db.raw.prepare(`SELECT tache FROM classement_usages WHERE categorie = 'modele'`).all();
  check('Classement des modèles inchangé (tâche = nature du fil, pas le rôle du créneau)', mo.length && mo.every(m => m.tache === 'coordinateur'), mo);

  // ---------------- La revue
  competences.ecrire('jacquard', 'vieille-oubliee', { description: 'Quand on range des factures', corps: 'Range les factures par mois.' });
  competences.ecrire('jacquard', 'toute-neuve', { description: 'Quand on trie des photos', corps: 'Trie par date.' });
  competences.ecrire('jacquard', 'mal-notee', { description: 'Quand on résume un PDF', corps: 'Résume le PDF en 5 points.' });
  classement.usage({ categorie: 'skill', candidat: 'mal-notee', thread_id: filCodeur.id, project_id: proj.id, source: 'test' });
  mod.noter({ type: 'skill', nom: 'mal-notee', etoiles: 1 }); mod.noter({ type: 'skill', nom: 'mal-notee', etoiles: 1 }); mod.noter({ type: 'skill', nom: 'mal-notee', etoiles: 2 });
  // Une mise à jour d'un rôle du socle à juger (le 2e modèle ne doit jamais proposer de le désactiver).
  ins({ type: 'role', nom: 'auditeur', genre: 'mise-a-jour', raison: 'nouvelle version proposée', contenu: { corps: 'Relis chaque livraison et signale les écarts.' } });
  const bilan = await mod.hebdo({ forcer: true });
  check('La revue tourne sans erreur', !bilan.erreur && bilan.revue >= 1, bilan);
  const revue = db.raw.prepare(`SELECT * FROM skills_relire WHERE genre = 'revue' AND statut = 'ouvert'`).all();
  const noms = revue.map(x => x.nom);
  check('Jamais « 999 jours », ni de « jamais utilisé(e) depuis »', revue.every(x => !/999|jamais utilis/.test(`${x.raison} ${x.titre}`)), revue.map(x => x.raison));
  check('Rôles du socle jamais signalés « sans usage » (jacquard-principal, pilotes, auditeur, relecteur, orchestrateur…)', !revue.some(x => x.type === 'role' && ROLES_SOCLE.has(x.nom)), noms);
  check('Rôle utilisé (codeur, testeur) non signalé', !noms.includes('codeur') && !noms.includes('testeur'), noms);
  check('Ajouté il y a moins de 30 jours : ignoré (juge-visuel, toute-neuve)', !noms.includes('juge-visuel') && !noms.includes('toute-neuve'), noms);
  const oubliee = revue.find(x => x.nom === 'vieille-oubliee');
  check('Ancienne et jamais utilisée : « aucun usage enregistré »', /^aucun usage enregistré \(créé·e ou modifié·e il y a 60 jours\)/.test(oubliee?.raison || ''), oubliee);
  const mal = revue.find(x => x.nom === 'mal-notee');
  check('Mal notée : note entière, comptée en avis (« 2/5 sur 3 avis »), jamais en signaux', /mal notée \([1-5]\/5 sur 3 avis\)/.test(mal?.raison || '') && !/signaux|\d[.,]\d/.test(mal?.raison || ''), mal?.raison);
  check('Mal notée : une réécriture proposée (contenu à valider)', !!mal?.contenu && /vérifier les sources/.test(mal.contenu));

  // À relire / Revue de la semaine
  const P = mod.page({ type: 'skill' });
  check('À relire : seulement les contenus à valider (réécriture, mise à jour), pas les simples signalements', P.a_relire.some(x => x.nom === 'mal-notee') && P.a_relire.some(x => x.nom === 'auditeur') && !P.a_relire.some(x => x.nom === 'vieille-oubliee'), P.a_relire.map(x => `${x.genre}:${x.nom}`));
  check('Revue de la semaine : les signalements sans contenu, une ligne chacun', P.revue_semaine.some(x => x.nom === 'vieille-oubliee') && !P.revue_semaine.some(x => x.nom === 'mal-notee') && P.revue_semaine.every(x => x.raison && x.nom), P.revue_semaine);

  // 2e modèle
  const surAuditeur = demandes.find(d => /Relis chaque livraison/.test(d.texte));
  check('2e modèle : reçoit le texte à juger (jamais à l’aveugle)', demandes.length >= 2 && demandes.every(d => d.texte.includes('Texte proposé :') && d.texte.split('Texte proposé :')[1].trim().length > 10), demandes.map(d => d.texte.slice(0, 120)));
  check('2e modèle : rien demandé pour un simple signalement (rien à juger)', !demandes.some(d => /vieille-oubliee|Range les factures/.test(d.texte)), demandes.map(d => d.texte.slice(0, 80)));
  check('2e modèle : rôle du socle marqué protégé (jamais désactiver)', /socle/.test(surAuditeur?.sys || '') && /jamais de le désactiver/.test(surAuditeur?.sys || ''), surAuditeur?.sys);
  check('2e modèle : texte plafonné', demandes.every(d => d.texte.length < RELECTURE_MAX * 1.6 + 500));
  const surMal = demandes.find(d => /Résume le PDF/.test(d.texte));
  check('2e modèle : une réécriture vient avec la version actuelle', /Version actuelle/.test(surMal?.texte || ''), surMal?.texte?.slice(0, 300));

  // Interface
  const h = revueHtml(P.revue_semaine, { esc: x => String(x ?? '') });
  check('Bloc replié unique « Revue de la semaine (n) »', /^<details class="sk-bloc sk-revue"><summary>Revue de la semaine \(\d+\)<\/summary>/.test(h) && (h.match(/<details/g) || []).length === 1 && !/<details[^>]*open/.test(h), h.slice(0, 200));
  check('Une ligne courte par élément, boutons Ignorer et Voir', (h.match(/sk-revue-l/g) || []).length === P.revue_semaine.length && /data-decision="refuser">Ignorer/.test(h) && /data-ouvrir="vieille-oubliee"[^>]*>Voir/.test(h), h);
  check('Revue vide : rien affiché', revueHtml([]) === '' && revueHtml(null) === '');
  mod.decider(P.revue_semaine.find(x => x.nom === 'vieille-oubliee').id, 'refuser');
  check('Ignorer : la ligne quitte la revue', !mod.page({ type: 'skill' }).revue_semaine.some(x => x.nom === 'vieille-oubliee'));
  const b2 = await mod.hebdo({ forcer: true });
  check('Ignorée : pas reposée la semaine suivante', !db.raw.prepare(`SELECT 1 FROM skills_relire WHERE nom = 'vieille-oubliee' AND statut = 'ouvert'`).get() && !b2.erreur, b2);
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
