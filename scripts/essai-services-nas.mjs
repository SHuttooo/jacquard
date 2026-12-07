// Essai RÉEL des services du NAS (01/12/2026) : une vraie lecture par service et par action, contre les vrais services,
// avec les vraies clés (fichier secret). Aucune écriture. Ne montre jamais une clé.
// Usage (sur le NAS, conteneur de Jacquard ou conteneur jetable avec le secret monté) :
//   node --no-warnings scripts/essai-services-nas.mjs            (toutes les lectures)
//   node --no-warnings scripts/essai-services-nas.mjs --docker   (en plus : conteneur jetable lancé, journaux, supprimé)
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const { createServicesNas, ACTIONS } = await import(pathToFileURL(join(ROOT, 'server', 'services-nas.mjs')).href);
const S = createServicesNas({ root: ROOT });
const ARGS = { chercher: { immich: { recherche: 'mer' }, paperless: { recherche: 'facture' }, jellyfin: { recherche: 'the' }, jellyseerr: { recherche: 'inception' }, radarr: { recherche: 'a', limite: 3 }, sonarr: { recherche: 'a', limite: 3 }, prowlarr: { recherche: 'ubuntu', limite: 3 }, audiobookshelf: { recherche: 'a' } } };
const resume = r => JSON.stringify(r).replace(/"lien":"[^"]*"/g, '"lien":"…"').slice(0, 220);
const bilan = [];
for (const [svc, a] of Object.entries(ACTIONS)) {
  for (const act of Object.keys(a.lecture)) {
    let args = ARGS[act]?.[svc] || { limite: 3 };
    if (act === 'album' || act === 'lire') continue; // besoin d'un id : fait plus bas à partir d'un résultat
    const t0 = Date.now();
    try { const r = await S.lire(svc, act, args); bilan.push([svc, act, 'OK', Date.now() - t0, resume(r)]); }
    catch (e) { bilan.push([svc, act, e.code === 'cle_absente' ? 'CLÉ ABSENTE' : 'ÉCHEC', Date.now() - t0, String(e.message).slice(0, 160)]); }
  }
}
// Lectures qui demandent un id pris dans un résultat réel.
try { const d = (await S.lire('paperless', 'recents', { limite: 1 })).documents?.[0]; if (d) { const r = await S.lire('paperless', 'lire', { id: d.id }); bilan.push(['paperless', 'lire', 'OK', 0, `document ${d.id} : ${r.longueur} caractères`]); } } catch (e) { bilan.push(['paperless', 'lire', e.code === 'cle_absente' ? 'CLÉ ABSENTE' : 'ÉCHEC', 0, e.message.slice(0, 120)]); }
try { const al = (await S.lire('immich', 'albums', {})).albums?.[0]; if (al) { const r = await S.lire('immich', 'album', { id: al.id, limite: 2 }); bilan.push(['immich', 'album', 'OK', 0, `${r.nom} : ${r.photos} photos`]); } } catch (e) { bilan.push(['immich', 'album', e.code === 'cle_absente' ? 'CLÉ ABSENTE' : 'ÉCHEC', 0, e.message.slice(0, 120)]); }
// Écriture : seulement PRÉPARÉE (aucun envoi), pour vérifier que la carte serait bien nommée.
try { const p = await S.preparerEcriture('jellyseerr', 'demander', { tmdb_id: 603, type: 'film' }); bilan.push(['jellyseerr', 'demander (préparé seulement)', 'OK', 0, p.phrase]); } catch (e) { bilan.push(['jellyseerr', 'demander (préparé seulement)', 'INFO', 0, e.message.slice(0, 160)]); }

for (const [s, a, etat, ms, info] of bilan) console.log(`${etat.padEnd(11)} ${s}.${a} (${ms} ms) ${info}`);
const ko = bilan.filter(b => b[2] === 'ÉCHEC');
console.log(`\n${bilan.filter(b => b[2] === 'OK').length} OK, ${bilan.filter(b => b[2] === 'CLÉ ABSENTE').length} clé absente, ${ko.length} échec(s)`);

if (process.argv.includes('--docker')) {
  const { createDockerNas } = await import(pathToFileURL(join(ROOT, 'server', 'docker-nas.mjs')).href);
  const D = createDockerNas({ root: ROOT });
  const etape = async (n, f) => { try { const r = await f(); console.log('OK   ', n, JSON.stringify(r).slice(0, 300)); return r; } catch (e) { console.log('ÉCHEC', n, e.message); process.exitCode = 1; return null; } };
  await etape('docker lister', async () => (await D.agir('lister', {})).resultat.conteneurs.length + ' conteneurs');
  await etape('docker lancer whoami', async () => (await D.agir('lancer', { nom: 'essai-whoami', image: 'traefik/whoami:v1.10', ports: [{ hote: 18080, conteneur: 80 }], but: 'essai de l’outil Docker' })).resultat);
  await new Promise(r => setTimeout(r, 3000));
  await etape('whoami répond sur 100.64.0.10:18080', async () => { const r = await fetch('http://100.64.0.10:18080/', { signal: AbortSignal.timeout(5000) }); const t = await r.text(); if (!/Hostname/i.test(t)) throw new Error(t.slice(0, 100)); return t.split('\n')[0]; });
  await etape('docker journaux', async () => (await D.agir('journaux', { nom: 'jacquard-lab-essai-whoami', lignes: 5 })).resultat.journaux);
  await etape('docker stats', async () => (await D.agir('stats', { nom: 'jacquard-lab-essai-whoami' })).resultat);
  await etape('docker arrêter un AUTRE conteneur → carte (pas exécuté)', async () => { const r = await D.agir('redemarrer', { nom: 'bazarr' }); if (!r.carte) throw new Error('pas de carte'); return r.carte.phrase; });
  await etape('docker vaultwarden → refusé', async () => { try { await D.agir('arreter', { nom: 'vaultwarden' }); throw new Error('ACCEPTÉ'); } catch (e) { if (/ACCEPTÉ/.test(e.message)) throw e; return e.message; } });
  await etape('docker supprimer whoami', async () => (await D.agir('supprimer', { nom: 'jacquard-lab-essai-whoami' })).resultat);
  await etape('docker plus de whoami', async () => { const l = (await D.agir('lister', {})).resultat.conteneurs; if (l.some(c => c.nom === 'jacquard-lab-essai-whoami')) throw new Error('encore là'); return 'supprimé'; });
}
process.exit(ko.length || process.exitCode ? 1 : 0);
