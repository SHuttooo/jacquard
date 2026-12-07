// Rendu Remotion sans écran pour l'atelier de Jacquard. Le modèle de projet est dans /remotion (paquets épinglés, navigateur
// déjà téléchargé à la construction de l'image : aucun accès réseau au rendu). Le dossier du travail contient props.json
// et, facultatif, Composition.tsx (le composant de l'agent, export par défaut) ; sinon le modèle « Titre » est utilisé.
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, copyFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, l) => (x.startsWith('--') ? [...a, [x.slice(2), l[i + 1]]] : a), []));
const travail = resolve(args.travail || '.');
const projet = join(travail, 'projet');
mkdirSync(projet, { recursive: true });
cpSync('/remotion/src', join(projet, 'src'), { recursive: true });
if (!existsSync(join(projet, 'node_modules'))) symlinkSync('/remotion/node_modules', join(projet, 'node_modules'));
copyFileSync('/remotion/package.json', join(projet, 'package.json'));
copyFileSync('/remotion/tsconfig.json', join(projet, 'tsconfig.json'));
if (existsSync(join(travail, 'Composition.tsx'))) copyFileSync(join(travail, 'Composition.tsx'), join(projet, 'src', 'Composition.tsx'));
// Navigateur sans écran téléchargé à la construction de l'image (npx remotion browser ensure) : jamais au rendu.
function navigateur() {
  const base = '/remotion/node_modules/.remotion/chrome-headless-shell';
  for (const v of existsSync(base) ? readdirSync(base) : []) { const f = join(base, v, 'linux64', 'chrome-headless-shell-linux64', 'chrome-headless-shell'); if (existsSync(f)) return f; }
  throw new Error('navigateur de Remotion absent de l’image (reconstruire atelier-motion)');
}
const browserExecutable = navigateur();
const props = JSON.parse(readFileSync(join(travail, 'props.json'), 'utf8'));
const t0 = Date.now();
const serveUrl = await bundle({ entryPoint: join(projet, 'src', 'index.ts'), webpackOverride: c => ({ ...c, cache: false }) });
const composition = await selectComposition({ serveUrl, id: 'Animation', inputProps: props, browserExecutable, chromiumOptions: { gl: 'swangle' } });
await renderMedia({
  composition, serveUrl, codec: args.codec || 'h264', outputLocation: resolve(travail, args.sortie), inputProps: props,
  concurrency: 2, browserExecutable, chromiumOptions: { gl: 'swangle' }, ...(args.codec === 'gif' ? { everyNthFrame: 2 } : {}),
  onProgress: ({ progress }) => { if (Math.round(progress * 100) % 25 === 0) process.stdout.write(`${Math.round(progress * 100)} % `); },
});
console.log(`\nRendu : ${composition.width}x${composition.height}, ${composition.durationInFrames} images à ${composition.fps} i/s, en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
