// Lexique personnel de la dictée (server/dictee-config.mjs) : niveaux, corrections, rapprochement, indice whisper.
// Usage : node scripts/test-lexique.mjs [dossier Suivi réel, pour vérifier aussi le vrai lexique]
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { definirDossierLexique, lexique, corrigerDictee, promptDictee } from '../server/dictee-config.mjs';

const d = mkdtempSync(join(tmpdir(), 'lexique-'));
writeFileSync(join(d, 'lexique-dictee.yaml'), `termes:
  - { terme: Novarobo, niveau: N1, prompt: true, casse: true, entendu: [Nova Robo, Novarobe] }
  - { terme: Claude Code, niveau: N1, prompt: true, entendu: [Cloud Code, CloudCode, clou de code] }
  - { terme: Claude, niveau: N1, entendu: [Klo, Klood] }
  - { terme: Qwen, niveau: N1, casse: true, entendu: [Kwen] }
  - { terme: Tailscale, niveau: N1, casse: true }
  - { terme: Ghostfolio, niveau: N2, prompt: true, casse: true }
  - { terme: ok next, niveau: N1, entendu: [okay next, "ok, nexte"] }
  - { terme: Secretnom, niveau: N3, prompt: true, entendu: [secret nom] }
  - { terme: Sansniveau, prompt: true, entendu: [sans niveau] }
  - { terme: Camille, niveau: N1, prompt: true, entendu: [Camile] }
`);
writeFileSync(join(d, 'lexique-dictee-mots.txt'), '# mots\nsorcellerie\nnovarobelle\n');
process.env.JACQUARD_LEXIQUE_DIR = d;
definirDossierLexique(d);

const L = lexique();
assert.equal(L.termes.length, 8, 'N3 et lignes sans niveau ignorées');
assert.equal(L.ignores, 2);
assert.ok(!L.termes.some(t => /Secret|Sansniveau/.test(t.terme)));

// Corrections explicites (mots entiers, majuscules ignorées, espaces souples), les plus longues d'abord.
assert.equal(corrigerDictee("J'ai parlé à Cloud  Code puis à Klo."), "J'ai parlé à Claude Code puis à Claude.");
assert.equal(corrigerDictee('comme clou de code'), 'comme Claude Code');
assert.equal(corrigerDictee('le modèle kwen et TAILSCALE'), 'le modèle Qwen et Tailscale');
assert.equal(corrigerDictee('Okay next'), 'ok next');
assert.equal(corrigerDictee('Ok, nexte.'), 'ok next.');
assert.equal(corrigerDictee('entretien chez Nova Robo vendredi, Camile'), 'entretien chez Novarobo vendredi, Camille');
assert.equal(corrigerDictee('le secret nom reste'), 'le secret nom reste', 'N3 jamais utilisé');
assert.equal(corrigerDictee('Klop et Kwenda'), 'Klop et Kwenda', 'mots entiers seulement');
// Remplacements de config/dictee.yaml toujours là.
assert.equal(corrigerDictee('dans MuJo Co puis  SO101.'), 'dans MuJoCo puis SO-101.');
// Rapprochement à une lettre près, seulement pour un mot inconnu de Camille.
assert.equal(corrigerDictee('Novarobot et Gostfolio'), 'Novarobo et Ghostfolio');
assert.equal(corrigerDictee('la novarobelle'), 'la novarobelle', 'mot connu de Camille : intact');
assert.equal(corrigerDictee('sorcellerie et Tailscales'), 'sorcellerie et Tailscale');
assert.equal(corrigerDictee('vraiment banal'), 'vraiment banal');

// Indice whisper : vocabulaire de config/dictee.yaml puis termes « prompt » du lexique, sans N3, sans doublon, borné.
const p = promptDictee('fin du texte');
assert.match(p, /^Camille, Novarobo, Claude Code, Ghostfolio. fin du texte$/, 'indice = termes « prompt » du lexique');
assert.ok(p.includes('Ghostfolio') && p.includes('Novarobo'));
assert.ok(!p.includes('Secretnom') && !p.includes('Sansniveau'));
assert.equal(p.split(/, |\. /).filter(x => x === 'Camille').length, 1, 'pas de doublon');
assert.ok(p.length <= 300 + 2 + 'fin du texte'.length + 1);

// Mot ambigu : remplacé seulement avec un indice proche.
const N = await import('../server/dictee-config.mjs');
N.modifierLexique({ action: 'modifier', ancien: 'Claude', terme: 'Claude', niveau: 'N1', entendu: ['Klo', 'Klood'], ambigu: ['cloud', 'load'], indices: ['opus', 'modele', 'anthropic'] });
assert.equal(corrigerDictee('demande à cloud avec Opus'), 'demande à Claude avec Opus');
assert.equal(corrigerDictee('le modèle de load est mieux'), 'le modèle de Claude est mieux');
assert.equal(corrigerDictee('mes fichiers sont dans le cloud de Google'), 'mes fichiers sont dans le cloud de Google');
// Édition (Réglages › Dictée) : ajout, modification, retrait, refus du N3, copie gardée, commentaires conservés.
import { readFileSync, readdirSync } from 'node:fs';
N.modifierLexique({ action: 'ajouter', terme: 'RoboStart', niveau: 'N1', entendu: 'Wander Craft, Wonder craft', casse: true });
assert.equal(corrigerDictee('stage chez wonder craft'), 'stage chez RoboStart');
assert.throws(() => N.modifierLexique({ action: 'ajouter', terme: 'RoboStart', niveau: 'N1' }), /déjà/);
assert.throws(() => N.modifierLexique({ action: 'ajouter', terme: 'Truc privé', niveau: 'N3' }), /N3/);
N.modifierLexique({ action: 'modifier', ancien: 'RoboStart', terme: 'RoboStart', niveau: 'N2', entendu: ['Ouandercraft'], prompt: true });
assert.equal(corrigerDictee('chez Ouandercraft'), 'chez RoboStart');
assert.ok(N.lexiqueEdition().termes.find(t => t.terme === 'RoboStart').niveau === 'N2');
N.modifierLexique({ action: 'retirer', terme: 'RoboStart' });
assert.ok(!N.lexiqueEdition().termes.some(t => t.terme === 'RoboStart'));
assert.ok(readFileSync(join(d, 'lexique-dictee.yaml'), 'utf8').includes('- { terme: Secretnom'), 'lignes non touchées gardées');
assert.ok(readdirSync(join(d, '_historique', 'lexique-dictee')).length >= 4, 'copie avant chaque changement');
// Fichier enregistré sous Windows (CRLF) : les lignes sont toujours reconnues.
writeFileSync(join(d, 'lexique-dictee.yaml'), readFileSync(join(d, 'lexique-dictee.yaml'), 'utf8').replace(/\n/g, '\r\n'));
assert.throws(() => N.modifierLexique({ action: 'ajouter', terme: 'Qwen', niveau: 'N1' }), /déjà/);
N.modifierLexique({ action: 'modifier', ancien: 'Qwen', terme: 'Qwen', niveau: 'N1', casse: true, entendu: ['Kwen', 'Quen'] });
assert.equal(corrigerDictee('quen'), 'Qwen');
assert.equal(N.ligneTerme({ terme: 'true', niveau: 'N1', entendu: ['a, b', 'x.'] }), '  - { terme: "true", niveau: N1, entendu: ["a, b", "x."] }');

// Vrai lexique de Camille (lecture seule) : il se charge, ne contient aucun N3, et l'indice reste dans la limite.
if (process.argv[2]) {
  delete process.env.JACQUARD_LEXIQUE_DIR; definirDossierLexique(process.argv[2]);
  const R = lexique();
  console.log(`lexique réel : ${R.termes.length} termes, ${R.termes.filter(t => t.prompt).length} dans l'indice, ${R.termes.reduce((n, t) => n + t.entendu.length, 0)} formes, ${R.mots.size} mots connus, ${R.ignores} lignes ignorées`);
  assert.ok(R.termes.length > 100);
  assert.equal(R.ignores, 0, 'aucune ligne N3 ni sans niveau dans le vrai lexique');
  console.log('indice :', promptDictee().length, 'caractères —', promptDictee());
  for (const [de, vers] of [['Cloud Code', 'Claude Code'], ['Camille Vinay', 'Camille Nom'], ['JVC Evolution', 'Jacquard Évolution'], ['okay next', 'ok next'], ['le modèle Kwen', 'le modèle Qwen'], ['la robe 5', 'la M2'], ['astre au labo', 'Astrolab'], ['lance load code', 'lance Claude Code'], ['demande à cloud avec Opus', 'demande à Claude avec Opus'], ['sauvegarde sur le cloud', 'sauvegarde sur le cloud'], ['Camille Nom', 'Camille Nom']])
    assert.equal(corrigerDictee(de), vers);
}
console.log('test-lexique : ok');
