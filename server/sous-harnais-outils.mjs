#!/usr/bin/env node
// Outils DANS un sous-harnais (copié en /harnais/outils.mjs, lecture seule). Seuls les outils du manifeste effectif
// (/harnais/manifeste.json) existent ; aucun outil d'écriture, d'envoi ni d'ordre de bourse n'est même codé ici.
//   node /harnais/outils.mjs servir                 reste en vie (le conteneur attend des `docker exec`)
//   node /harnais/outils.mjs <outil> [argument]     lister_fichiers, lire_fichier, chercher, lire_portefeuille
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';

const M = JSON.parse(readFileSync(new URL('./manifeste.json', import.meta.url), 'utf8'));
const [, , outil, arg = ''] = process.argv;
const racines = M.montages.map(m => m.cible);
const dedans = p => { const a = resolve(p); return racines.some(r => { const x = relative(r, a); return !x.startsWith('..') && !isAbsolute(x); }); };
const sortir = (code, o) => { process.stdout.write(JSON.stringify(o) + '\n'); process.exit(code); };

const OUTILS = {
  lister_fichiers: (d = racines[0]) => { if (!dedans(d)) throw new Error('hors des dossiers montés'); return readdirSync(d).map(n => ({ nom: n, dossier: statSync(join(d, n)).isDirectory() })); },
  lire_fichier: f => { if (!dedans(f)) throw new Error('hors des dossiers montés'); const s = statSync(f); if (s.size > 2e6) throw new Error('fichier trop gros'); return readFileSync(f, 'utf8'); },
  chercher: mot => { const out = []; const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); const s = statSync(p); if (s.isDirectory()) walk(p); else if (s.size < 2e6 && readFileSync(p, 'utf8').includes(mot)) out.push(p); } }; racines.forEach(walk); return out; },
  lire_portefeuille: () => {
    const f = racines.map(r => join(r, 'portefeuille.json')).find(existsSync);
    if (!f) throw new Error('portefeuille.json absent');
    const p = JSON.parse(readFileSync(f, 'utf8'));
    const lignes = (p.positions || []).map(x => ({ ...x, valeur: +(x.quantite * x.cours).toFixed(2) }));
    return { lignes, total: +lignes.reduce((s, x) => s + x.valeur, 0).toFixed(2), devise: p.devise || 'EUR', ordres_reels: 'impossible dans ce harnais' };
  },
};

if (outil === 'servir') { console.log(`sous-harnais ${M.nom} prêt : outils ${M.outils.join(', ')}`); setInterval(() => {}, 1 << 30); }
else if (!M.outils.includes(outil) || !OUTILS[outil]) sortir(2, { erreur: `outil « ${outil} » absent de ce harnais`, outils: M.outils });
else { try { sortir(0, { ok: true, resultat: OUTILS[outil](arg || undefined) }); } catch (e) { sortir(1, { erreur: e.message }); } }
