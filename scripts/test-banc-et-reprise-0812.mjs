// Banc et reprise (08/12 soir) : quota épuisé ≠ échec du lot, /api/comptes-externes hors gestion des comptes, banc sans attente d'une heure.
//   node scripts/test-banc-et-reprise-0812.mjs
import { readFileSync } from 'node:fs';
import { repriseApresQuota, MARGE_REPRISE_QUOTA_MS, ATTENTE_QUOTA_MAX_MS } from '../server/sel-tache.mjs';

let ok = 0, ko = 0;
const t = (nom, v, detail = '') => { if (v) ok++; else { ko++; console.log(`ÉCHEC ${nom}${detail ? ` : ${detail}` : ''}`); } };
const lire = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// 1. Reprise d'une tâche après un quota épuisé (tâche #119 du lot 34).
const now = Date.parse('2026-12-08T19:08:52Z');
const quota = (resetsAt, extra = {}) => Object.assign(new Error('Quota Claude (abonnement) épuisé (5 heures : 100 %)'), { quotaEpuise: { fournisseur: 'claude', fenetre: '5 heures', resetsAt } }, extra);
t('erreur ordinaire : pas de reprise', repriseApresQuota(new Error('autre'), now) === null);
t('pas d\'erreur : pas de reprise', repriseApresQuota(null, now) === null);
const r1 = repriseApresQuota(quota('2026-12-08T23:40:00Z'), now);
t('quota 5 h : reprise à la remise à zéro + marge', r1 === Date.parse('2026-12-08T23:40:00Z') + MARGE_REPRISE_QUOTA_MS, String(r1 && new Date(r1).toISOString()));
t('quota sans heure : reprise dans 30 min', repriseApresQuota(quota(null), now) === now + 30 * 60e3);
t('quota déjà rouvert : au moins une minute', repriseApresQuota(quota('2026-12-08T18:00:00Z'), now) === now + 60e3);
t('quota de la semaine (trop loin) : pas de reprise seule', repriseApresQuota(quota(new Date(now + ATTENTE_QUOTA_MAX_MS + 3600e3).toISOString()), now) === null);
t('tâche arrêtée par l’utilisateur : pas de reprise', repriseApresQuota(quota('2026-12-08T23:40:00Z', { arrete: true }), now) === null);

// 2. Le runner marque l'erreur de quota et la tâche revient « à faire » au lieu de « bloque ».
const run = lire('server/runner.mjs');
t('runner : erreur de quota marquée quotaEpuise', /throw Object\.assign\(new Error\(`Quota \$\{chain\[0\]\.provider\.nom\} épuisé[\s\S]{0,400}quotaEpuise: \{/.test(run));
t('runner : reprise après quota branchée dans le catch des tâches', /const reprise = repriseApresQuota\(e\);\s*\n\s*if \(reprise\) \{\s*transactionTour\(\(\) => \{\s*programmerTache\(task, reprise, sel\);\s*setTask\(\{ etat: 'a_faire'/.test(run));
t('runner : reprise sur le même moteur', run.includes('runTask(tache.id, { sel: e.donnees?.sel })'));

// 3. /api/comptes-externes n'est plus avalé par la gestion des comptes (403 « retape ta phrase »).
const sec = lire('server/securite.mjs');
const m = sec.match(/async function comptes\(req, res, url, readBody, json\) \{\s*\n\s*const p = url\.pathname;[\s\S]*?\n\s*(if \(p !== '\/api\/comptes' && !p\.startsWith\('\/api\/comptes\/'\)\) return false;)/);
t('securite.comptes : préfixe exact', !!m);
const garde = p => !(p !== '/api/comptes' && !p.startsWith('/api/comptes/'));
t('comptes-externes hors gestion des comptes', !garde('/api/comptes-externes') && !garde('/api/comptes-externes/x/tester'));
t('gestion des comptes toujours prise', garde('/api/comptes') && garde('/api/comptes/ma-phrase') && garde('/api/comptes/u-1'));

// 4. Banc : une réponse d'erreur (quota) n'est plus un « bonjour » réussi ; demandes.sh sans attente d'une heure.
const rob = lire('scripts/banc-reel/robot.mjs');
const crit = rob.match(/check\('Réponse non vide et sans message technique', rep\.length > 2 && !(\/.*?\/i?)\.test\(rep\)/);
t('robot : critère trouvé', !!crit);
if (crit) {
  const re = new Function(`return ${crit[1]}`)();
  t('robot : réponse de quota refusée', re.test("⚠️ Erreur (Claude (abonnement)) : You've hit your 5-hour limit · resets 12:40am (Europe/Paris)"));
  t('robot : vraie réponse acceptée', !re.test('Bonjour l’utilisateur, ça va bien, merci : je suis là.'));
}
const dem = lire('scripts/banc-reel/demandes.sh');
t('demandes.sh : plus d\'attente d\'une heure', !/-lt 3600/.test(dem));
t('demandes.sh : un seul banc à la fois (verrou)', /mkdir \$D\/\.verrou/.test(dem) && /docker ps .*banc-jacquard/.test(dem));
t('demandes.sh : quota → pas de résultat, nouvel essai plus tard', /if\(!ok&&quota\)\{[^}]*\.quota'[\s\S]*process\.exit\(0\);\}/.test(dem) && /echo \$\(\( \$\(date \+%s\) \+ 1800 \)\) > \$D\/\.quota/.test(dem));

console.log(`test-banc-et-reprise-0812 : ${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
