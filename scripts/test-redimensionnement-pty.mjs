import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { creerRedimensionnement } = createRequire(import.meta.url)('../electron/redimensionnement-pty.cjs');
// Les modes ANSI peuvent être coupés à n'importe quelle frontière de chunk.
for (let coupe = 0; coupe <= 8; coupe++) {
  const tailles = [];
  const g = creerRedimensionnement({ retenirEdition: true, taille: {cols:80,rows:24}, appliquer: t=>tailles.push(t) });
  const edition='\x1b[?2004h';
  g.sortie(edition.slice(0,coupe));
  g.sortie(edition.slice(coupe));
  g.demander({cols:90,rows:25});
  g.demander({cols:100,rows:26});
  assert.equal(tailles.length,0,'Aucun SIGWINCH pendant édition');
  g.sortie('echo prompt');
  assert.equal(tailles.length,0,'Du texte ordinaire ne clôt pas édition');
  g.sortie('\x1b[?2004l\r\nresultat\x1b[?2004hprompt');
  assert.deepEqual(tailles,[{cols:100,rows:26}],'Dernière taille appliquée une seule fois entre deux prompts');
  g.demander({cols:110,rows:27});
  g.sortie('x');
  assert.equal(tailles.length,1,'Ne pas rejouer le mode du précédent chunk');
  g.sortie('\x1b[?1049h');
  assert.equal(tailles.length,2,'Application plein écran redimensionnée immédiatement');
  g.demander({cols:120,rows:28});
  assert.equal(tailles.length,3);
  g.sortie('\x1b[?1049l');
  g.demander({cols:130,rows:29});
  assert.equal(tailles.length,3,'Retour édition protégé');
}
const autres=[];
const g=creerRedimensionnement({taille:{cols:80,rows:24},appliquer:t=>autres.push(t)});
g.sortie('\x1b[?2004h');g.demander({cols:100,rows:30});g.demander({cols:100,rows:30});
assert.equal(autres.length,1,'Autres shells immédiats, dimensions identiques ignorées');
console.log('OK : modes fragmentés, dernière taille, transitions dans un chunk, plein écran et autres shells.');
