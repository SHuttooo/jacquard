// Fin de tour et bilan (06/12, fiches a54e442fd26a, 90adae2843c0, 6ca6d91d86a3) :
//  - « Statut : TERMINÉ » refusé tant qu'un sous-fil lancé par ce fil n'a pas rendu son résultat ;
//  - la vérification dit si l'exécutant a réellement lancé des tests ou seulement lu ;
//  - le cadrage n'affiche plus « [object Object] » pour un critère écrit en objet dans config/cadrage.yaml ;
//  - un tableau collé, une citation ou une adresse web ne déclenchent plus le cadrage d'un livrable.
// Sans appel de modèle.   node --no-warnings scripts/test-fin-bilan-0612.mjs
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
let ok = 0, ko = 0;
const check = (nom, c, i = '') => { if (c) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, String(i).slice(0, 400)); } };
const charger = async f => { try { return await import(f); } catch (e) { console.log('ÉCHEC import', f, e.message); ko++; return {}; } };

const fin = await charger('../server/fin-fiable.mjs');
const cad = await charger('../server/cadrage.mjs');

// ---------- 1. Sous-fils ouverts ----------
const sf = fin.statutAvecSousFils;
check('statutAvecSousFils exporté', typeof sf === 'function');
if (typeof sf === 'function') {
  const r = sf({ statut: 'termine' }, ['fil-a', 'fil-b']);
  check('TERMINÉ + 2 sous-fils ouverts → pas_fini', r.statut === 'pas_fini' && r.ouverts.length === 2, JSON.stringify(r));
  check('TERMINÉ sans sous-fil → termine', sf({ statut: 'termine' }, []).statut === 'termine');
  check('PAS FINI reste pas_fini, sans liste', sf({ statut: 'pas_fini' }, ['x']).statut === 'pas_fini' && sf({ statut: 'pas_fini' }, ['x']).ouverts.length === 0);
  check('bilan absent → null', sf(null, ['x']).statut === null);
  check('entrées vides ignorées', sf({ statut: 'termine' }, [null, '']).statut === 'termine');
}
check('consigne du bilan : jamais TERMINÉ avec un sous-fil en cours', /sous-fil/.test(fin.CONSIGNE_BILAN_ETAT || '') && /lancer_fil/.test(fin.CONSIGNE_BILAN_ETAT || ''));

// ---------- 2. Exécution réelle du tour ----------
const ex = fin.executionDuTour;
check('executionDuTour exporté', typeof ex === 'function');
if (typeof ex === 'function') {
  const a = ex([], { consigne: 'corrige le bug et lance les tests', rapport: 'tests OK' });
  check('aucun test lancé alors que la consigne en parle → lecture_seule + attendus', a.statut === 'lecture_seule' && a.attendus && /aucun test/.test(a.libelle), JSON.stringify(a));
  const b = ex([{ type: 'tests', erreur: false }, { type: 'tests', erreur: true }, { type: 'autre' }], { consigne: 'npm test' });
  check('2 tests dont 1 en échec → executee', b.statut === 'executee' && b.tests === 2 && b.echecs === 1 && /1 en échec/.test(b.libelle), JSON.stringify(b));
  const c = ex(null, { consigne: 'écris le résumé' });
  check('sans tests attendus → libellé neutre', c.statut === 'lecture_seule' && !c.attendus, JSON.stringify(c));
}

// ---------- 3. Branchement dans le moteur (lecture du source) ----------
const runner = readFileSync(join(ROOT, 'server', 'runner.mjs'), 'utf8');
check('runner importe statutAvecSousFils et executionDuTour', /import\s*\{[^}]*statutAvecSousFils[^}]*\}\s*from '\.\/fin-fiable\.mjs'/.test(runner) && /import\s*\{[^}]*executionDuTour[^}]*\}\s*from '\.\/fin-fiable\.mjs'/.test(runner));
check('runner : sous-fils ouverts cherchés par parent_thread_id', /parent_thread_id/.test(runner) && /statutAvecSousFils\(/.test(runner));
check('runner : le message dit « Pas encore fini » quand un sous-fil travaille', /Pas encore fini/.test(runner));
check('runner : la vérification annonce l’exécution réelle', /executionDuTour\(/.test(runner) && /Exécution : \$\{execTour\.libelle\}/.test(runner) && /en lecture seule/.test(runner));

// ---------- 4. Critères en objet dans le cadrage ----------
check('texteCritere exporté', typeof cad.texteCritere === 'function');
if (typeof cad.texteCritere === 'function') {
  check('objet → « clé : valeur »', cad.texteCritere({ 'aucun fait inventé': 'sources citées' }) === 'aucun fait inventé : sources citées');
  check('texte inchangé', cad.texteCritere('relu') === 'relu');
}
if (cad.lireConfigCadrage && cad.blocCadrage) {
  const conf = cad.lireConfigCadrage(ROOT);
  const types = Object.entries(conf.types || {});
  const avecObjet = types.filter(([, d]) => [].concat(d.criteres || []).some(c => c && typeof c === 'object'));
  check('config : au moins un critère écrit en objet (cas réel)', avecObjet.length > 0);
  for (const [type, def] of types) {
    const det = { type, def, score: 2, motifs: [] };
    let blocs = [];
    try { blocs.push(cad.blocCadrage({ det })); } catch (e) { blocs.push('ERREUR ' + e.message); }
    const txt = blocs.join('\n');
    if (!txt.includes('[object Object]') && !txt.startsWith('ERREUR')) continue;
    check(`bloc ${type} sans « [object Object] »`, false, txt.slice(0, 300));
  }
  check('aucun bloc de cadrage ne contient « [object Object] »', !types.some(([type, def]) => { try { return String(cad.blocCadrage({ det: { type, def, score: 2, motifs: [] } })).includes('[object Object]'); } catch { return true; } }));
}

// ---------- 5. Contenu collé ≠ demande ----------
if (cad.detecterLivrable && cad.lireConfigCadrage) {
  const conf = cad.lireConfigCadrage(ROOT);
  const d = t => cad.detecterLivrable({ texte: t, conf });
  check('vraie demande reconnue : « fais-moi le rapport du TP »', !!d('fais-moi le rapport du TP4 en pdf'));
  const tableau = 'laquelle est la mieux ?\n| modèle | prix | rapport vitesse/prix |\n|---|---|---|\n| ADS-1300 | 210 | rend vite |\n| HL-L2400 | 131 | rapport ok |';
  check('tableau collé + question → pas de livrable', d(tableau) === null, JSON.stringify(d(tableau)));
  const cite = 'tu en penses quoi ?\n> Fais un rapport complet et une présentation pour lundi';
  check('citation « > » + question → pas de livrable', d(cite) === null, JSON.stringify(d(cite)));
  check('adresse web avec /rapport/ → pas de livrable', d('regarde https://exemple.fr/fais-le-rapport-final') === null);
  check('demande + tableau collé → reste reconnue', !!d('fais-moi un rapport à partir de ça :\n| a | b |\n| 1 | 2 |'));
}

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
