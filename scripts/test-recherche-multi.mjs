// Test de la recherche web groupée (fiche G4) : faux moteur local, aucun réseau.
import assert from 'node:assert/strict';
import { rechercheMulti, normaliserUrl, MAX_REQUETES } from '../server/recherche-multi.mjs';

const base = {
  a: [{ titre: 'A1', url: 'https://www.exemple.fr/p/?utm_source=x#top', extrait: 'a' }, { titre: 'A2', url: 'https://a.fr/2' }],
  b: [{ titre: 'B1', url: 'https://exemple.fr/p', extrait: 'b' }, { titre: 'B2', url: 'https://b.fr/2' }],
  c: [{ titre: 'C1', url: 'https://c.fr/1' }],
};
let appels = 0, enCours = 0, pic = 0;
const moteur = async q => {
  appels++; enCours++; pic = Math.max(pic, enCours);
  await new Promise(r => setTimeout(r, 20)); enCours--;
  if (q === 'panne') throw new Error('moteur en panne');
  return base[q] || [{ titre: q, url: `https://x.fr/${q}` }];
};

assert.equal(normaliserUrl('https://www.Exemple.fr/p/?utm_source=x#top'), normaliserUrl('https://exemple.fr/p'));

// 3 requêtes, parallèle, aucun doublon
let r = await rechercheMulti(['a', 'b', 'c'], { moteur });
assert.equal(appels, 3); assert.equal(pic, 3, 'lancées en parallèle');
const cles = r.resultats.map(x => normaliserUrl(x.url));
assert.equal(new Set(cles).size, cles.length, 'aucun doublon');
assert.equal(r.resultats.length, 4); assert.equal(r.doublons_retires, 1);
assert.deepEqual(r.resultats.find(x => x.titre === 'A1').trouve_par, ['a', 'b']);

// un échec n'annule pas les autres
r = await rechercheMulti(['a', 'panne', 'c'], { moteur });
assert.equal(r.erreurs.length, 1); assert.equal(r.erreurs[0].requete, 'panne');
assert.equal(r.resultats.length, 3);

// plus de 8 : tronqué, le reste signalé
appels = 0;
r = await rechercheMulti(Array.from({ length: 11 }, (_, i) => `q${i}`), { moteur });
assert.equal(appels, MAX_REQUETES); assert.equal(r.requetes.length, 8); assert.equal(r.ignorees.length, 3);

// chaîne simple, requêtes vides ou répétées
r = await rechercheMulti('a', { moteur }); assert.equal(r.requetes.length, 1);
r = await rechercheMulti(['a', ' a ', ''], { moteur }); assert.equal(r.requetes.length, 1);
await assert.rejects(rechercheMulti([], { moteur }), /aucune requête/);
await assert.rejects(rechercheMulti(['a'], {}), /moteur/);
console.log('recherche-multi : OK');
