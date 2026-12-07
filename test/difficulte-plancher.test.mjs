// Plancher Auto par rôle (27/11) : coordinateur / code Jacquard jamais sous Argon (Google) ni sous Sonnet/Opus (Claude).
import test from 'node:test';
import assert from 'node:assert/strict';
import { choisirAuto } from '../server/difficulte.mjs';

const familles = { 'gemini-3.8-pro': { niveaux: ['low', 'high', 'xhigh'] }, 'gemini-4-argon': { niveaux: ['low', 'high'] }, 'gemini-3.8-flash': { niveaux: ['low'] } };
const providers = { antigravity: { type: 'agy-cli', status: async () => ({ familles }) }, claude: {} };

test('coordinateur + « test » → Argon / Opus', async () => {
  assert.equal((await choisirAuto('antigravity:auto', { texte: 'test', role: 'coordination', kind: 'coordinateur', providers })).modele, 'gemini-4-argon');
  assert.equal((await choisirAuto('claude:auto', { texte: 'test', role: 'coordination', providers })).modele, 'opus');
});
test('fil de code Jacquard (chantier) + « test » → Argon / Sonnet', async () => {
  assert.equal((await choisirAuto('antigravity:auto', { texte: 'test', role: 'chat', chantier: true, providers })).modele, 'gemini-4-argon');
  assert.equal((await choisirAuto('claude:auto', { texte: 'test', role: 'code', providers })).modele, 'sonnet');
});
test('sous-fil léger + « test » → Flash / Haiku', async () => {
  assert.equal((await choisirAuto('antigravity:auto', { texte: 'test', role: 'simple', chantier: true, providers })).modele, 'gemini-3.8-flash');
  assert.equal((await choisirAuto('claude:auto', { texte: 'test', role: 'chat', providers })).modele, 'haiku');
});
test('le plancher ne fait jamais descendre (difficile reste au plus fort)', async () => {
  const t = 'Fais un audit complet de l\'architecture et propose une refactorisation étape par étape avec migration.';
  assert.equal((await choisirAuto('antigravity:auto', { texte: t, role: 'coordination', providers })).modele, 'gemini-3.8-pro');
});
