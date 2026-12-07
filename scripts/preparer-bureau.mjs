#!/usr/bin/env node
// Prepares the code shipped inside the desktop app (desktop-only mode, no server needed):
// build/jacquard-code = server, interface, config, prompts, scripts + production dependencies.
// Run by `npm run dist*` before electron-builder; electron/bureau-seul.cjs installs it in ~/Jacquard on first launch.
import { cpSync, renameSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..');
const SORTIE = join(RACINE, 'build', 'jacquard-code');
const DOSSIERS = ['server', 'web', 'config', 'prompts', 'plugin', 'scripts', 'modeles'];
const FICHIERS = ['package.json', 'package-lock.json', 'LICENSE', 'README.md', 'README.fr.md', 'THIRD_PARTY.md'];

rmSync(SORTIE, { recursive: true, force: true });
mkdirSync(SORTIE, { recursive: true });
const garder = s => !/(^|[\\/])(local\.yaml|prive\.local\.yaml|node_modules)$/.test(s) && basename(s) !== '.DS_Store';
for (const d of DOSSIERS) if (existsSync(join(RACINE, d))) cpSync(join(RACINE, d), join(SORTIE, d), { recursive: true, filter: garder });
for (const f of FICHIERS) if (existsSync(join(RACINE, f))) cpSync(join(RACINE, f), join(SORTIE, f));

// Production dependencies only (no Electron, no test browser).
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
execFileSync(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: SORTIE, stdio: 'inherit', shell: process.platform === 'win32' });

// electron-builder never copies a folder named node_modules into extraResources: shipped as modules-node,
// renamed back by electron/bureau-seul.cjs when it installs the code.
renameSync(join(SORTIE, 'node_modules'), join(SORTIE, 'modules-node'));

// Version stamp: the app reinstalls the code in ~/Jacquard when it changes (your data is kept).
const pkg = JSON.parse(readFileSync(join(RACINE, 'package.json'), 'utf8'));
let rev = '';
try { rev = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: RACINE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {}
writeFileSync(join(SORTIE, '.version-bureau'), `${pkg.version}${rev ? '+' + rev : ''}-${Date.now()}`);
console.log(`Desktop code ready: ${SORTIE}`);
