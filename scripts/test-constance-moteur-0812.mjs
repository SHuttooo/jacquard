// Constance du moteur d'un fil + alerte « Modèle non disponible : » sans raison (08/12 soir, retours de l’utilisateur).
//   node scripts/test-constance-moteur-0812.mjs
import { readFileSync } from 'node:fs';
import { estSelAuto, moteurRetenu, aRetenir, texteEcart } from '../server/constance-moteur.mjs';

let ok = 0, ko = 0;
const t = (nom, v, detail = '') => { if (v) ok++; else { ko++; console.log(`ÉCHEC ${nom}${detail ? ` : ${detail}` : ''}`); } };

// 1. Ce qui compte comme « Auto ».
t('auto général', estSelAuto('auto') && estSelAuto('') && estSelAuto(null));
t('Auto d’un fournisseur exclu (fournisseur déjà fixe, modèle selon la difficulté)', !estSelAuto('claude:auto') && !estSelAuto('antigravity:auto'));
t('local:auto et choix explicite exclus', !estSelAuto('local:auto') && !estSelAuto('claude:opus') && !estSelAuto('codex:gpt-6.2-sol'));

// 2. Moteur retenu : gardé tant qu'il marche.
const byId = { claude: { id: 'claude', nom: 'Claude (abonnement)' }, codex: { id: 'codex', nom: 'Codex' }, antigravity: { id: 'antigravity', nom: 'Gemini' } };
const dispo = () => ({ rang: 0, etat: 'disponible' });
t('aucun retenu → choix normal', moteurRetenu({ retenu: null, selDemande: 'auto', byId }).sel === null);
t('retenu disponible → repris tel quel', moteurRetenu({ retenu: 'claude:opus', selDemande: 'auto', byId, etat: dispo, charge: () => ({ pct: 20 }) }).sel === 'claude:opus');
t('retenu sans modèle → fournisseur seul', moteurRetenu({ retenu: 'antigravity:', selDemande: 'auto', byId, etat: dispo }).sel === 'antigravity:');
t('Auto du même fournisseur → retenu gardé', moteurRetenu({ retenu: 'claude:sonnet', selDemande: 'claude:auto', byId, etat: dispo }).sel === 'claude:sonnet');

// 3. Changement seulement sur panne ou quota, annoncé, sans oublier le moteur d'origine.
const hs = moteurRetenu({ retenu: 'claude:opus', selDemande: 'auto', byId, etat: () => ({ rang: 2, libelle: 'Claude : quota épuisé (5 heures)' }) });
t('quota épuisé → mis de côté', hs.sel === null && !hs.oublier && /quota épuisé/.test(hs.raison));
const presque = moteurRetenu({ retenu: 'codex:gpt-6.2-sol', selDemande: 'auto', byId, etat: dispo, charge: () => ({ pct: 93, fenetre: '5 heures' }), seuil: 90 });
t('quota presque plein (≥ seuil) → mis de côté, pas oublié', presque.sel === null && !presque.oublier && /93 %/.test(presque.raison));
t('lent mais disponible → gardé (pas de changement pour un ralentissement)', moteurRetenu({ retenu: 'claude:opus', selDemande: 'auto', byId, etat: () => ({ rang: 1, etat: 'lent' }) }).sel === 'claude:opus');
t('annonce écrite', /mis de côté pour ce tour : .*quota épuisé.*revient/.test(texteEcart({ retenu: 'claude:opus', raison: hs.raison })));
t('erreur de la santé → pas de blocage', moteurRetenu({ retenu: 'claude:opus', selDemande: 'auto', byId, etat: () => { throw new Error('x'); } }).sel === 'claude:opus');

// 4. Oubli : fournisseur retiré, ou Auto d'un autre fournisseur choisi par l’utilisateur.
t('fournisseur absent → oublié', moteurRetenu({ retenu: 'mistral:x', selDemande: 'auto', byId }).oublier === true);
t('Auto d\'un autre fournisseur → oublié', moteurRetenu({ retenu: 'claude:opus', selDemande: 'codex:auto', byId, etat: dispo }).oublier === true);

// 5. Ce qui est retenu : le premier choix d'un Auto, jamais un secours ni une tâche, et une seule fois.
t('premier tour Auto → retenu', aRetenir({ selAuto: true, dejaRetenu: false, rang: 0 }));
t('déjà retenu → inchangé', !aRetenir({ selAuto: true, dejaRetenu: true, rang: 0 }));
t('secours (rang 1) → pas retenu', !aRetenir({ selAuto: true, dejaRetenu: false, rang: 1 }));
t('bascule de quota → pas retenu', !aRetenir({ selAuto: true, dejaRetenu: false, rang: 0, secours: true }));
t('tâche → pas retenu', !aRetenir({ selAuto: true, dejaRetenu: false, rang: 0, tache: true }));
t('choix explicite → pas retenu', !aRetenir({ selAuto: false, dejaRetenu: false, rang: 0 }));

// 6. Câblage (lecture du code).
const runner = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8');
const index = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
const db = readFileSync(new URL('../server/db.mjs', import.meta.url), 'utf8');
const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const iConst = runner.indexOf('const selAutoTour = estSelAuto(sel)'), iSpec = runner.indexOf('let specialite = null;'), iAuto = runner.indexOf("if (/^[\\w-]+:auto$/.test(sel) && sel !== 'local:auto')");
t('runner : constance avant spécialité et Auto par difficulté', iConst > 0 && iConst < iSpec && iSpec < iAuto, `${iConst} ${iSpec} ${iAuto}`);
t('runner : retenu enregistré après un tour réussi', /aRetenir\(\{ selAuto: selAutoTour[^\n]*moteur_retenu: `\$\{provider\.id\}/.test(runner));
t('db : colonne moteur_retenu', /addCol\('threads', 'moteur_retenu'/.test(db) && /'choix_effort', 'moteur_retenu'\]/.test(db));
t('PATCH : nouveau choix → retenu remis à zéro, jamais réglé par le client', /delete b\.moteur_retenu; if \('choix_modele' in b/.test(index));

// 7. Alerte « Modèle non disponible : » : jamais vide, jamais pour un quota (le tour bascule), jamais sur un faux refus.
t('api() : cause écrite même sans JSON ni statusText', /j\.error \|\| r\.statusText \|\| `le serveur n'a pas répondu \(HTTP \$\{r\.status\}\)`/.test(app) && /sans_raison: !j\.error/.test(app));
t('memoriserChoix : faux refus → choix gardé, pas de « Modèle non disponible »', /if \(!refusModeleReel\(e\)\) \{ toast\(`Choix du modèle pas encore enregistré/.test(app));
t('refusModeleReel : 400 avec raison seulement', /e\.status === 400 && !e\.sans_raison/.test(app));
t('serveur : quota épuisé accepté au choix et à l\'envoi', /function verifierChoixModele[\s\S]{0,200}if \(!e\?\.quotaEpuise\) throw e;/.test(index)
  && !/runner\.resolveChain\(b\.(sel|choix_modele)/.test(index) && (index.match(/verifierChoixModele\(/g) || []).length >= 4);
t('serveur : un refus sans message garde une raison', /e\.message \|\| 'modèle refusé \(raison inconnue\)'/.test(index));

console.log(`test-constance-moteur-0812 : ${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
