#!/usr/bin/env node
// Crée le compte administrateur d'une installation neuve, depuis le serveur lui-même (dans Docker, l'interface ne
// peut pas le faire : seule une requête venue de la machine est de confiance pour ce premier compte).
// Usage (avant ou après le premier démarrage) :
//   docker compose -f deploy/docker/docker-compose.yml run --rm --no-deps jacquard node scripts/creer-admin.mjs
// La phrase de passe n'est gardée que sous forme chiffrée (scrypt) ; le serveur crée le compte à son prochain démarrage.
import { scryptSync, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import readline from 'node:readline';

const DIR = process.env.JACQUARD_SECRETS_DIR || join(homedir(), '.jacquard');
const HASH = join(DIR, 'phrase.hash'), COMPTE = join(DIR, 'phrase.compte.json');

// Une seule interface pour toutes les questions (sinon des lignes tapées d'avance se perdent) ; saisie masquée pour la phrase.
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
let masque = false;
const ecrire = rl._writeToOutput?.bind(rl);
rl._writeToOutput = (s) => { if (!masque || /[:] $/.test(s)) ecrire?.(s); };
const lignes = rl[Symbol.asyncIterator]();
async function question(q, cache = false) {
  masque = cache; process.stdout.write(q);
  const { value = '' } = await lignes.next();
  if (cache) process.stdout.write('\n');
  masque = false; return String(value).trim();
}

if (existsSync(HASH)) { console.log(`An account is already waiting to be created (${HASH}). Restart Jacquard.`); process.exit(0); }
const nom = (await question('Your name (displayed): ')) || 'Me';
let identifiant = (await question('Username (letters, digits, . _ -): ')).toLowerCase();
if (!/^[a-z0-9._-]{2,32}$/.test(identifiant)) { console.error('Invalid username (2 to 32 characters: letters, digits, . _ -).'); process.exit(1); }
const phrase = await question('Passphrase (at least 10 characters): ', true);
if (phrase.length < 10) { console.error('Passphrase too short.'); process.exit(1); }
if ((await question('Confirm the passphrase: ', true)) !== phrase) { console.error('The two passphrases differ.'); process.exit(1); }

const salt = randomBytes(16);
mkdirSync(DIR, { recursive: true, mode: 0o700 });
writeFileSync(HASH, `${salt.toString('hex')}:${scryptSync(phrase, salt, 64).toString('hex')}`, { mode: 0o600 });
writeFileSync(COMPTE, JSON.stringify({ identifiant, nom: nom.slice(0, 60) }), { mode: 0o600 });
try { chmodSync(HASH, 0o600); chmodSync(COMPTE, 0o600); } catch {}
rl.close();
console.log(`Account "${identifiant}" ready: it will be created the next time Jacquard starts.`);
