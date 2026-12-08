import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { resoudre } from './fichier-telechargeable.mjs';
import { obtenirImagePublique } from './vignettes.mjs';

const lancer = promisify(execFile);
const MAX_OCTETS = 10 * 1024 * 1024;
const MAX_PIXELS = 8_000_000;

export const estUrlImage = source => /^https?:/i.test(source);

async function lireImage(source, base, options) {
  if (typeof source !== 'string' || !source.trim()) throw new Error('source manquante');
  if (estUrlImage(source)) {
    if (!options.urlsPermises) throw new Error('URL refusée dans ce fil');
    return obtenirImagePublique(source, options);
  }
  if (isAbsolute(source.replace(/\\/g, '/'))) throw new Error('chemin interdit');
  const fichier = resoudre(base, source);
  if (!fichier.ok) throw new Error(fichier.error);
  const fd = await open(join(await realpath(base), fichier.rel), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (!stat.isFile()) throw new Error('fichier image attendu');
    if (stat.size > MAX_OCTETS) throw new Error('image trop lourde');
    const morceaux = [];
    for await (const bloc of fd.createReadStream({ end: MAX_OCTETS, autoClose: false })) morceaux.push(bloc);
    const image = Buffer.concat(morceaux);
    if (image.length > MAX_OCTETS) throw new Error('image trop lourde');
    return image;
  } finally {
    await fd.close();
  }
}

/** Une image PNG, première trame des images animées, à la taille native et alignée en haut. */
export async function imageComparer({ a, b, base, urlsPermises = true, ...options }) {
  const [gauche, droite] = await Promise.all([a, b].map(source => lireImage(source, base, { urlsPermises, ...options })));
  const dossier = await mkdtemp(join(tmpdir(), 'jacquard-image-comparer-'));
  try {
    const entrees = [join(dossier, 'gauche'), join(dossier, 'droite')];
    await writeFile(entrees[0], gauche);
    await writeFile(entrees[1], droite);
    const args = entrees.flatMap(f => [
      '-protocol_whitelist', 'file', '-format_whitelist', 'png_pipe,jpeg_pipe,webp_pipe,gif,mov',
      '-max_pixels', String(MAX_PIXELS), '-threads', '1', '-i', f,
    ]);
    const { stdout: png } = await lancer('ffmpeg', [
      '-nostdin', '-v', 'error', '-max_alloc', '67108864', '-filter_complex_threads', '1', ...args,
      '-filter_complex', '[0:v]format=rgba[a];[1:v]format=rgba[b];[a][b]xstack=inputs=2:layout=0_0|w0_0:fill=black',
      '-frames:v', '1', '-threads', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1',
    ], { encoding: 'buffer', timeout: 15_000, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024 });
    if (png.length < 24) throw new Error('image vide');
    return { png, largeur: png.readUInt32BE(16), hauteur: png.readUInt32BE(20) };
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('FFmpeg indisponible sur le serveur');
    throw new Error('images illisibles, trop grandes ou délai de composition dépassé');
  } finally {
    await rm(dossier, { recursive: true, force: true });
  }
}
