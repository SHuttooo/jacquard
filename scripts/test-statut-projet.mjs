// Test ciblé : état agrégé d'un projet sur sa carte (web/statut-projet.js, 03/12/2026). Un échec ne remplace plus l'état :
// « En cours » tant que quelque chose tourne, « Fait » si tout est fini, les échecs en compteur à côté. Sans navigateur.
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { statutProjetCarte, libelleEchecs } = await import(pathToFileURL(join(ROOT, 'web', 'statut-projet.js')).href);
let ok = 0, ko = 0;
const t = (nom, v, info = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, info); } };
const els = (spec) => Object.entries(spec).flatMap(([stade, n]) => Array.from({ length: n }, (_, i) => ({ stade, titre: `${stade} ${i}`, activite: new Date(Date.now() - i * 1000).toISOString() })));

// Cas de l’utilisateur : « Jacquard — évolution », 1 tâche échouée, 3 chantiers qui tournent, 12 faits.
const a = statutProjetCarte({ elements: els({ echoue: 1, travaille: 3, fait: 12 }) });
t('1 échec + 3 en cours + 12 faits → « En cours », pas « Échoué »', a.stade === 'travaille', JSON.stringify(a));
t('… et le compteur dit 1 échec', a.echecs === 1 && libelleEchecs(a.echecs) === '1 échec');
const b = statutProjetCarte({ elements: els({ echoue: 2, fait: 5 }) });
t('tout fini avec 2 échecs → « Fait », compteur « 2 échecs »', b.stade === 'fait' && libelleEchecs(b.echecs) === '2 échecs', JSON.stringify(b));
const c = statutProjetCarte({ elements: els({ echoue: 3 }) });
t('seulement des échecs → « Fait » (fini), jamais « Échoué » comme état', c.stade === 'fait' && c.echecs === 3, JSON.stringify(c));
t('fait seul → « Fait », aucun compteur', (x => x.stade === 'fait' && x.echecs === 0 && libelleEchecs(x.echecs) === '')(statutProjetCarte({ elements: els({ fait: 4 }) })));
t('reste prévu (rien ne tourne) → « Prévu »', statutProjetCarte({ elements: els({ prevu: 1, fait: 2, echoue: 1 }) }).stade === 'prevu');
t('un élément t\'attend → « T’attend » même si d\'autres tournent', statutProjetCarte({ elements: els({ attend: 1, travaille: 2, echoue: 1 }) }).stade === 'attend');
const d = statutProjetCarte({ demandes: 2, elements: els({ echoue: 1, travaille: 1 }) });
t('demandes en attente → « T’attend » avec la raison, échecs comptés', d.stade === 'attend' && /2 demandes/.test(d.raison) && d.echecs === 1, JSON.stringify(d));
t('aucun élément → calme', statutProjetCarte({ elements: [] }).stade === 'calme');
t('raison = l\'élément en cours le plus récent', statutProjetCarte({ elements: [{ stade: 'echoue', titre: 'x' }, { stade: 'travaille', titre: '#4 chantier', detail: 'tests' }] }).raison === '#4 chantier : tests');

// Branchement : la carte du projet passe par le module et affiche le compteur à part.
const app = readFileSync(join(ROOT, 'web', 'app.js'), 'utf8');
t('app.js importe statut-projet.js', /import \{ statutProjetCarte, libelleEchecs \} from '\/statut-projet\.js'/.test(app));
t('app.js : statutProjet passe par statutProjetCarte', /const statutProjet = p => \{[\s\S]{0,300}statutProjetCarte\(/.test(app));
t('app.js : compteur an-echecs à côté de l’état', /class="an-echecs"[^`]*libelleEchecs\(statutProjet\(p\)\.echecs\)/.test(app));
t('app.js : plus de badge « Échoué » comme état du projet', !/\['attend', 'echoue', 'travaille'\]\.includes\(st\)/.test(app));
const sw = readFileSync(join(ROOT, 'web', 'sw.js'), 'utf8');
t('sw.js met statut-projet.js en cache (hors ligne)', sw.includes("'/statut-projet.js'"));
t('style.css : style du compteur', readFileSync(join(ROOT, 'web', 'style.css'), 'utf8').includes('.an-echecs {'));

console.log(`\n${ok} réussis, ${ko} échecs`);
process.exit(ko ? 1 : 0);
