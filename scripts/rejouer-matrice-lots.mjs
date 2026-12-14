// Rejoue les assertions historiques sur les réponses fautives, sans micro ni service externe.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import { casEncoreVerts, verdict } from './tester-avant-correctif.mjs';
import { verifierMatrice, CAS_ADVERSES } from '../server/exigences-lot.mjs';

function rejouer(commit, fichier, lignes, contexte) {
  const source = execFileSync('git', ['show', commit + ':' + fichier], { encoding: 'utf8' });
  const resultats = [];
  const relever = (test, ok) => resultats.push({ test, code: ok ? 0 : 1 });
  for (const prefixe of lignes) {
    const ligne = source.split('\n').find(l => l.trimStart().startsWith(prefixe));
    assert.ok(ligne, prefixe);
    runInNewContext(ligne, { ...contexte, check: relever, t: relever }, { timeout: 500 });
  }
  assert.equal(resultats.length, lignes.length);
  // Le reste du banc est rouge : son code global ne suffit pas pour sauver le témoin.
  const sortie = resultats.map(r => (r.code === 0 ? 'OK   ' : 'ÉCHEC ') + r.test).join('\n');
  const resultat = verdict([{ test: fichier, code: 1, casVerts: casEncoreVerts(fichier, sortie) }]);
  assert.equal(resultat.code, 1);
  console.log(resultat.texte);
}

rejouer('c13de4fa', 'test/ui/t47-dictee-cercle-usage.mjs',
  ["check('arrêt par le micro : texte du début conservé'"],
  { TEXTE: 'avant', e: { texte: 'avant' } });
rejouer('1ca04d5c', 'scripts/test-juge-vision-directe.mjs',
  ["t('témoin : voir_image depuis un fil ordinaire"], { vAutre: { status: 500, j: {} } });
const cas = CAS_ADVERSES.map((c, i) => 'A' + (i + 1) + ' : ' + c).join('\n');
assert.ok(verifierMatrice('E6 : FAIT — rejugé\n' + cas, '', []).some(x => x.startsWith('E6 ')));
console.log('E6 sans modification refusée avant la relecture.');
