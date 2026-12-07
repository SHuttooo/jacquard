// Adresses dictées : distance d'édition et suggestions (sans réseau : faux module Gmail).
import assert from 'node:assert/strict';
import { distance, adresses, proches, suggerer } from '../server/adresses-proches.mjs';

assert.equal(distance('dupnt31', 'dupont31'), 1);
assert.equal(distance('abc', 'abc'), 0);
assert.deepEqual(adresses('Papa <Dupont31@mail-exemple.fr>, x@y.com'), ['dupont31@mail-exemple.fr', 'x@y.com']);
assert.deepEqual(proches('dupnt31@mail-exemple.fr', ['dupont31@mail-exemple.fr', 'autre@yahoo.fr', 'dupont31@mail-exemple.com']), ['dupont31@mail-exemple.fr']);
assert.deepEqual(proches('dupnt31@mail-exemple.fr', ['dupnt31@mail-exemple.fr']), []);

const faux = { chercher: async (_c, q) => q.startsWith('from:dupnt31') ? [] : q.startsWith('from:connu') ? [{ de: 'connu@yahoo.fr', a: '' }] : [{ de: 'Papa <dupont31@mail-exemple.fr>', a: 'moi@example.com' }] };
assert.deepEqual(await suggerer(faux, 'perso', 'dupnt31@mail-exemple.fr'), [{ dicte: 'dupnt31@mail-exemple.fr', proposees: ['dupont31@mail-exemple.fr'] }]);
assert.deepEqual(await suggerer(faux, 'perso', 'connu@yahoo.fr'), []);
console.log('test-adresses-proches : OK');
