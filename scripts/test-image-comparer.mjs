import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';
import { imageComparer } from '../server/image-comparer.mjs';

const dossier = mkdtempSync(join(tmpdir(), 'image-comparer-'));
after(() => rmSync(dossier, { recursive: true, force: true }));
const base = join(dossier, 'projet');
mkdirSync(base);
const lancer = promisify(execFile);
const png = async (couleur, taille) => (await lancer('ffmpeg', [
  '-v', 'error', '-f', 'lavfi', '-i', `color=${couleur}:s=${taille}`,
  '-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1',
], { encoding: 'buffer' })).stdout;
const rouge = await png('red', '40x20');
const bleu = await png('blue', '60x30');
writeFileSync(join(base, 'a.png'), rouge);
writeFileSync(join(base, 'b.png'), bleu);
writeFileSync(join(dossier, 'hors.png'), bleu);
symlinkSync('../hors.png', join(base, 'lien.png'));

test('assemble les fichiers du projet, en ordre et à leur taille native', async () => {
  const { png, largeur, hauteur } = await imageComparer({ a: 'a.png', b: 'b.png', base });
  assert.deepEqual([largeur, hauteur], [100, 30]);
  const sortie = join(dossier, 'comparaison.png');
  writeFileSync(sortie, png);
  const { stdout: pixels } = await lancer('ffmpeg', [
    '-v', 'error', '-i', sortie, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-threads', '1', 'pipe:1',
  ], { encoding: 'buffer' });
  assert.equal(pixels.length, largeur * hauteur * 3);
  assert.ok(pixels[0] > 240 && pixels[2] < 10, 'rouge à gauche');
  assert.ok(pixels[40 * 3] < 10 && pixels[40 * 3 + 2] > 240, 'bleu à droite');
});

for (const ip of ['127.0.0.1', '192.168.1.1', '10.0.0.1']) {
  test(`refuse l’adresse privée ${ip}`, async () => {
    await assert.rejects(imageComparer({ a: 'a.png', b: `http://${ip}/b.png`, base }), /adresse non publique/);
  });
}

for (const chemin of ['../hors.png', join(dossier, 'hors.png'), 'lien.png']) {
  test(`refuse le chemin hors projet ${chemin}`, async () => {
    await assert.rejects(imageComparer({ a: chemin, b: 'b.png', base }), /chemin interdit/);
  });
}

test('accepte une URL publique d’image sans réseau réel', async () => {
  const { largeur } = await imageComparer({
    a: 'a.png', b: 'https://images.example/b.png', base,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetch: async () => ({ status: 200, ok: true, headers: new Headers({ 'content-type': 'image/png' }), body: [bleu] }),
  });
  assert.equal(largeur, 100);
});

test('applique la règle des vignettes à chaque redirection', async () => {
  let appels = 0;
  await assert.rejects(imageComparer({
    a: 'a.png', b: 'https://images.example/b.png', base,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetch: async () => {
      appels++;
      return { status: 302, headers: new Headers({ location: 'http://127.0.0.1/b.png' }) };
    },
  }), /adresse non publique/);
  assert.equal(appels, 1);
});
