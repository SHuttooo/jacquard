// Reprise après une mise en service (07/12, fix/reprise-apres-maj) : un tour coupé par un arrêt CONTRÔLÉ (SIGTERM :
// maj.sh, mise-en-service-nas.sh, docker restart) est repris sans consommer une des 2 reprises automatiques du fil ; au
// plus MAX_REPRISES_GRATUITES d'affilée ; une coupure non contrôlée (panne, processus perdu) compte toujours.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createFiabilite, CAUSE_ARRET_CONTROLE, MAX_REPRISES_GRATUITES } from '../server/fiabilite.mjs';

let ok = 0, ko = 0;
const check = (n, c, i = '') => { if (c) { ok++; console.log('OK   ', n); } else { ko++; console.log('ÉCHEC', n, String(i).slice(0, 300)); } };
const db = { raw: new DatabaseSync(':memory:') };
const avant = createFiabilite({ db, instance: 'avant' });
const T = avant.tours;
const nouveau = (reprise_de = null) => T.debut({ thread_id: 'f1', project_id: 'p', message_id: 1, kind: 'chat', reprise_de });

// Coupure non contrôlée : la reprise compte.
const a = nouveau();
T.marquer(a, 'repris', 'redemarrage');
const b = nouveau(a);
check('panne : la reprise consomme une reprise (0 → 1)', T.get(b).reprises === 1, T.get(b).reprises);

// Arrêt contrôlé : cause posée, tour toujours en cours (repris au démarrage).
check('arretControle marque le tour en cours', T.arretControle([b]) === 1);
check('… cause arret_controle, état en_cours', T.get(b).cause === CAUSE_ARRET_CONTROLE && T.get(b).etat === 'en_cours', JSON.stringify(T.get(b)));
check('… un tour fini n\'est pas touché', (() => { const x = nouveau(); T.fin(x); T.arretControle([x]); return T.get(x).cause !== CAUSE_ARRET_CONTROLE; })());
const apres = createFiabilite({ db, instance: 'apres' });
check('au redémarrage, le tour coupé est un orphelin à reprendre', apres.tours.orphelins(new Map()).some(t => t.id === b));
apres.tours.marquer(b, 'repris', CAUSE_ARRET_CONTROLE);
const c = apres.tours.debut({ thread_id: 'f1', message_id: 1, kind: 'chat', reprise_de: b });
check('arrêt contrôlé : la reprise ne consomme RIEN (reste à 1)', apres.tours.get(c).reprises === 1, apres.tours.get(c).reprises);
check('cause gardée après marquage (chaîne des gratuites lisible)', apres.tours.gratuitesChaine(b) === 1);

// Boucle de redémarrages (un tour qui provoquerait chaque redémarrage) : au plus MAX gratuites d'affilée.
let prec = c, vus = [];
for (let k = 0; k < MAX_REPRISES_GRATUITES + 2; k++) { apres.tours.marquer(prec, 'repris', CAUSE_ARRET_CONTROLE); const n = apres.tours.debut({ thread_id: 'f1', message_id: 1, kind: 'chat', reprise_de: prec }); vus.push(apres.tours.get(n).reprises); prec = n; }
check(`au plus ${MAX_REPRISES_GRATUITES} reprises gratuites d'affilée, ensuite elles comptent`, vus.slice(0, MAX_REPRISES_GRATUITES - 1).every(r => r === 1) && vus.at(-1) > 1, vus.join(','));

// Câblage : arrêt propre (index.mjs) et reprise (runner.mjs).
const idx = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8'), run = readFileSync(new URL('../server/runner.mjs', import.meta.url), 'utf8');
check('arrêt propre : les tours restants sont notés arrêt contrôlé', /surArret[\s\S]{0,1500}fia\.tours\.arretControle\(/.test(idx));
check('reprise des conversations : un arrêt contrôlé ne consomme pas le compteur', /cause === 'arret_controle'[\s\S]{0,300}reprisesRedemarrage\.autoriser/.test(idx));
check('recupererTours : reprise permise si gratuite même avec 2 reprises utilisées', /\(t\.reprises < maxReprises \|\| gratuite\)/.test(run) && /const controle = t\.cause === 'arret_controle'/.test(run));
console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
