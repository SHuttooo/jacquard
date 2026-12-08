// Rendu du module « Skills et rôles » (retouches du 07/12 soir, essai de la page dans le Chrome de l’utilisateur) :
//   1. pastilles lisibles en clair ET en sombre (couleurs du thème, plus de fond clair codé en dur) ;
//   2. notes : nombre d'avis ENTIER et réel ; sans avis « pas encore noté » et étoiles vides (l'a priori ne s'affiche pas) ;
//   3. compétences : seulement celles partagées par 2 éléments ou plus, le reste derrière « + n autres » ; « specialite »
//      (catégorie générique) n'est pas une compétence.
// Fonctions de rendu pures de web/skills.js + module serveur sur une base jetable. Usage : node scripts/test-module-skills-rendu.mjs
import { mkdtempSync, rmSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../server/db.mjs';
import { createCompetences, competencesDe } from '../server/competences.mjs';
import { createRolesFils } from '../server/roles.mjs';
import { createClassement } from '../server/classement.mjs';
import { createSkillsModule } from '../server/skills-module.mjs';
import { noteHtml, competencesHtml, etoilesHtml } from '../web/skills.js';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'jacquard-skills-rendu-'));
let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK  ', n); } else { ko++; console.log('ÉCHEC', n, typeof i === 'string' ? i : JSON.stringify(i).slice(0, 500)); } };
const pleines = h => (h.match(/class="p"/g) || []).length;

try {
  // ---------------- 1. Pastilles : couleurs du thème
  const src = readFileSync(join(ROOT, 'web', 'skills.js'), 'utf8');
  const regle = sel => (src.match(new RegExp(`\\${sel}\\{[^}]*\\}`)) || [''])[0];
  const badge = regle('.sk-badge'), chip = regle('.sk-chip'), carte = regle('.sk-carte');
  check('Pastille .sk-badge : texte et fond du thème (var(--text-2), var(--surface-2)), bordure du thème', /color:var\(--text-2/.test(badge) && /background:var\(--surface-2/.test(badge) && /border:1px solid var\(--border/.test(badge), badge);
  check('Pastille .sk-badge : aucun fond clair codé en dur (blanc sur blanc en sombre)', !/background:(#|var\(--hover)/.test(badge) && !/#fff|#eee/.test(badge), badge);
  check('Puces de compétence et cartes : couleurs du thème', /color:var\(--text-2/.test(chip) && /background:var\(--surface/.test(carte) && /color:var\(--text/.test(carte), { chip, carte });
  check('Plus de variables inconnues du thème (--line, --hover)', !/var\(--(line|hover)\b/.test(src));
  check('« à relire » : couleur d’alerte du thème', /\.sk-badge\.relire\{[^}]*color:var\(--warn/.test(src));

  // ---------------- 2. Notes
  const sans = noteHtml({ nom: 'x', avis: 0, etoiles: 3.4, note: 0.6 }, { type: 'skill' });
  check('Sans avis : « pas encore noté », étoiles vides (l’a priori 3,4 ne s’affiche pas)', /pas encore noté/.test(sans) && pleines(sans) === 0 && !/3[.,]4/.test(sans), sans);
  const avec = noteHtml({ nom: 'x', avis: 3, etoiles: 4.2 }, { type: 'skill' });
  check('Avec avis : « 4,2/5 · 3 avis », 4 étoiles pleines', /4,2\/5 · 3 avis/.test(avec) && pleines(avec) === 4, avec);
  const virgule = noteHtml({ nom: 'x', avis: 2.7, etoiles: 4.2 }, { type: 'skill' });
  check('Nombre d’avis toujours entier', /· 3 avis/.test(virgule) && !/2[.,]7/.test(virgule), virgule);
  const tienne = noteHtml({ nom: 'x', avis: 0, etoiles: null, ta_note: 3 }, { type: 'skill' });
  check('Ta note seule (3 étoiles, aucun vote) : dite comme telle', /ta note : 3\/5/.test(tienne) && pleines(tienne) === 3, tienne);
  check('Étoiles vides sans note', pleines(etoilesHtml(null, { type: 'skill', nom: 'x' })) === 0);

  // ---------------- 3. Compétences
  const liste = [{ nom: 'recherche-web', n: 5 }, { nom: 'comparatif-prix', n: 2 }, { nom: 'atelier-video', n: 1 }, { nom: 'images', n: 1 }];
  const ferme = competencesHtml(liste);
  check('Compétences : seulement les partagées (2 ou plus) + « + 2 autres »', /recherche-web/.test(ferme) && /comparatif-prix/.test(ferme) && !/atelier-video|data-comp-filtre="images"/.test(ferme) && /\+ 2 autres/.test(ferme), ferme);
  const ouvert = competencesHtml(liste, { ouvert: true });
  check('« + n autres » déplie le reste (et « moins » le replie)', /atelier-video/.test(ouvert) && /data-comp-filtre="images"/.test(ouvert) && /data-comp-plus="0"/.test(ouvert), ouvert);
  check('Compétence choisie toujours visible même seule', /data-comp-filtre="images"/.test(competencesHtml(liste, { choisie: 'images' })));
  check('Rien à afficher sans compétence', competencesHtml([]) === '');

  // ---------------- Serveur : specialite, avis réels
  check('« categorie: specialite » n’est pas une compétence (nom pris à la place)', competencesDe({ nom: 'images', categorie: 'specialite' })[0]?.nom === 'images' && !competencesDe({ nom: 'x', competences: [{ nom: 'specialite' }] }).length);
  const db = openDb(join(dir, 'u.db'));
  const competences = createCompetences({ root: ROOT, dataDir: dir, db });
  const rolesBib = createRolesFils({ db, root: ROOT, etats: competences.etats });
  const classement = createClassement({ db });
  const mod = createSkillsModule({ db, competences, roles: rolesBib, classement, automatique: false });
  competences.ecrire('jacquard', 'images-essai', { description: 'Quand il faut décrire ou retoucher une image', corps: 'Regarde, décris.', entete: { categorie: 'specialite' } });
  competences.ecrire('jacquard', 'comparatif-a', { description: 'Quand il faut comparer des prix en détail', corps: 'Compare.', entete: { competences: 'comparatif-prix' } });
  competences.ecrire('jacquard', 'comparatif-b', { description: 'Quand il faut comparer deux prix vite', corps: 'Compare vite.', entete: { competences: 'comparatif-prix' } });
  let p = mod.page({});
  check('Page : aucune compétence « specialite », même pour les skills du dépôt', !p.competences.some(c => c.nom === 'specialite') && !p.cartes.some(c => c.competences.some(k => k.nom === 'specialite')), p.competences.filter(c => /special/.test(c.nom)));
  check('Page : compétence partagée comptée (comparatif-prix ≥ 2)', (p.competences.find(c => c.nom === 'comparatif-prix')?.n || 0) >= 2);
  let a = p.cartes.find(c => c.nom === 'comparatif-a');
  check('Carte sans avis : etoiles null, avis 0 (la note d’a priori reste pour le classement)', a.etoiles === null && a.avis === 0 && typeof a.note === 'number', a);
  mod.noter({ type: 'skill', nom: 'comparatif-a', etoiles: 5 });
  a = mod.page({}).cartes.find(c => c.nom === 'comparatif-a');
  check('5 étoiles (2 votes) = 1 avis, note affichée', a.avis === 1 && a.etoiles > 3, a);
  mod.noter({ type: 'skill', nom: 'comparatif-a', etoiles: 4, competence: 'comparatif-prix' });
  a = mod.page({}).cartes.find(c => c.nom === 'comparatif-a');
  const ca = a.competences.find(c => c.nom === 'comparatif-prix');
  check('Note par compétence : 1 avis entier', ca.avis === 1 && ca.etoiles > 3 && a.avis === 2, { a: a.avis, ca });
  check('Rendu d’une carte notée : nombre entier d’avis', /· 2 avis/.test(noteHtml(a, { type: 'skill' })), noteHtml(a, { type: 'skill' }));
  void mkdirSync; void writeFileSync;
} catch (e) { ko++; console.log('ÉCHEC exception', e.stack); }
finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
