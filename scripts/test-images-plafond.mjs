// Plafond d'images des agents (13/12) : aucun plafond maison par défaut, réglable, et vraie limite → file + reprise.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normaliserReglagesImages, pauseLimiteImages, heureSuivante } from '../server/images.mjs';

assert.deepEqual(normaliserReglagesImages({}), { limite_horaire_agents: 0 }, 'par défaut : aucun plafond maison');
assert.equal(normaliserReglagesImages({ limite_horaire_agents: 50 }).limite_horaire_agents, 50);
assert.equal(normaliserReglagesImages({ limite_horaire_agents: -3 }).limite_horaire_agents, 0);
assert.equal(normaliserReglagesImages({ limite_horaire_agents: 99999 }).limite_horaire_agents, 1000);
assert.equal(normaliserReglagesImages({ limite_horaire_agents: 'x' }).limite_horaire_agents, 0);

assert.equal(pauseLimiteImages(['ChatGPT : Rate limit reached for images, try again in 20m'], 0), 15 * 60e3, 'vraie limite : en file');
assert.equal(pauseLimiteImages(['Gemini : 429 Too Many Requests'], 1), 30 * 60e3, 'délai croissant');
assert.equal(pauseLimiteImages(['Gemini : 429'], 5), 2 * 3600e3, 'plafonné à 2 h');
assert.equal(pauseLimiteImages(['Gemini : 429'], 12), 0, 'pas sans fin');
assert.equal(pauseLimiteImages(['ChatGPT : contenu refusé'], 0), 0, 'autre échec : pas de file');
assert.equal(pauseLimiteImages(['Gemini : 429', 'ChatGPT : contenu refusé'], 0), 0, 'échec mixte : pas de file');
assert.equal(pauseLimiteImages([], 0), 0);
assert.equal(pauseLimiteImages(['Gemini : 429'], 0, { reprises_max: 0 }), 0, 'reprises_max 0 : aucune reprise');
assert.ok(!/for \(const r of refs\) copyFileSync[^\n]*\n[^\n]*\n\s*}\s*\n\s*db\.raw/.test(readFileSync(new URL('../server/images.mjs', import.meta.url), 'utf8')), 'une seule copie des références par essai');
assert.match(heureSuivante(new Date(2026, 11, 13, 20, 41)), /^21:00$/);

const route = readFileSync(new URL('../server/routes-agents.mjs', import.meta.url), 'utf8');
assert.doesNotMatch(route, /images cette heure-ci : demande à l’utilisateur/, 'plus de renvoi de la question à l’utilisateur');
assert.doesNotMatch(route, /agentQuota\(from, 'image', 20\)/, 'plus de plafond fixe de 20');
console.log('Plafond d’images : 17 cas OK');
