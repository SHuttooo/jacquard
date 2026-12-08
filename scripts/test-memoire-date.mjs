// Une seule date par ligne de mémoire (07/12, point 14 Astrolab : « - 2026-12-07 : 2026-12-07 : l’utilisateur a validé Q256… »).
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ajouterAuProjet, ajouterAuProfil, dateEnTete } from '../server/memoire-routage.mjs';

let ok = 0, ko = 0;
const vrai = (v, nom, detail = '') => { if (v) { ok++; console.log(`  ok   ${nom}`); } else { ko++; console.log(`  ÉCHEC ${nom}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`); } };
const dir = mkdtempSync(join(tmpdir(), 'memoire-date-'));
const D = '2026-12-07';
try {
  const f = join(dir, 'memoire.md');
  const r = ajouterAuProjet(f, '2026-12-07 : l’utilisateur a validé Q256 (oui aux 4) pour Astro Lab', { date: D });
  vrai(r.ligne === '- 2026-12-07 : l’utilisateur a validé Q256 (oui aux 4) pour Astro Lab', 'cas réel : la date n’apparaît qu’une fois', r.ligne);
  vrai((readFileSync(f, 'utf8').match(/2026-12-07/g) || []).length === 1, 'fichier : une seule date sur la ligne');
  vrai(ajouterAuProjet(f, '2026-12-05 — chantier accès PC livré', { date: D }).ligne === '- 2026-12-05 : chantier accès PC livré', 'date différente en tête : elle devient la date de la ligne (pas deux dates)');
  vrai(ajouterAuProjet(f, '06/12 : budget du Pilote augmenté', { date: D }).ligne === '- 2026-12-06 : budget du Pilote augmenté', 'date jj/mm en tête : convertie, une seule date');
  vrai(ajouterAuProjet(f, 'Le dossier .claude du dépôt ne se copie pas', { date: D }).ligne === '- 2026-12-07 : Le dossier .claude du dépôt ne se copie pas', 'sans date en tête : date du jour, comme avant');
  vrai(ajouterAuProjet(join(dir, 'm2.md'), '12/3 tests passent sur le banc du PC', { date: D }).ligne === '- 2026-12-07 : 12/3 tests passent sur le banc du PC', 'un chiffre sans séparateur n’est pas pris pour une date');
  vrai(ajouterAuProjet(f, '2026-12-07 : l’utilisateur a validé Q256 (oui aux 4) pour Astro Lab', { date: D }).deja === true, 'le même fait daté reste reconnu « déjà connu »');
  const p = join(dir, 'profil.md');
  const rp = ajouterAuProfil(p, '2026-12-07 : préfère des réponses de 3 à 5 lignes', { categorie: 'preferences', date: D });
  vrai(rp.ligne === '- 2026-12-07 [préférence] préfère des réponses de 3 à 5 lignes', 'mémoire globale (profil) : une seule date aussi', rp.ligne);
  vrai(dateEnTete('45/12 : x', D).fait === '45/12 : x', 'jour impossible (45) : pas une date');
} finally { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
