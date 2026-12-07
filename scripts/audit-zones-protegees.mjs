// Audit des zones protégées (garde v2, 30/11) : liste les fichiers MODIFIÉS récemment dans des dossiers où aucun agent de
// Jacquard ne peut écrire (Administratif est monté en lecture seule dans le conteneur ; Suivi/_prive ne reçoit que des
// ajouts par le serveur). Une modification récente y vient donc de l’utilisateur lui-même… ou d'un agent qui a travaillé HORS
// de Jacquard (Claude Code par SSH sur l'hôte, par exemple), que le garde ne voit pas.
// Lecture seule : rien n'est modifié. À lancer sur l'hôte (ou dans un conteneur qui monte ces dossiers en lecture).
//
//   node scripts/audit-zones-protegees.mjs [--jours 7] [--json] <dossier> [<dossier>…]
//   ex. node scripts/audit-zones-protegees.mjs --jours 7 /volume1/@home/utilisateur/Administratif
import { readdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const i = args.indexOf('--jours'); const jours = i >= 0 ? Number(args.splice(i, 2)[1]) || 7 : 7;
const json = args.includes('--json'); const racines = args.filter(a => a !== '--json');
if (!racines.length) { console.error('usage : node scripts/audit-zones-protegees.mjs [--jours 7] [--json] <dossier>…'); process.exit(2); }
const depuis = Date.now() - jours * 86400e3;
const trouves = [];
const MAX = 200000; let vus = 0;
const parcourir = d => {
  let l = []; try { l = readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of l) {
    if (++vus > MAX) return;
    const p = join(d, e.name);
    if (e.isDirectory()) { if (!/^(@eaDir|#recycle|\.versions)$/.test(e.name)) parcourir(p); continue; }
    let st; try { st = lstatSync(p); } catch { continue; }
    // ctime : change aussi quand on copie un fichier en gardant sa date (cp -p, rsync -a) ; mtime seul le manquerait.
    const t = Math.max(st.mtimeMs, st.ctimeMs);
    if (t >= depuis) trouves.push({ chemin: p, modifie: new Date(st.mtimeMs).toISOString(), change: new Date(st.ctimeMs).toISOString(), octets: st.size, uid: st.uid });
  }
};
for (const r of racines) parcourir(r);
trouves.sort((a, b) => b.change.localeCompare(a.change));
if (json) console.log(JSON.stringify({ jours, racines, nombre: trouves.length, fichiers: trouves }, null, 1));
else {
  console.log(`${trouves.length} fichier(s) modifié(s) ou ajouté(s) depuis ${jours} jour(s) dans : ${racines.join(', ')}`);
  for (const f of trouves.slice(0, 200)) console.log(`${f.change.slice(0, 16).replace('T', ' ')}  ${f.chemin}  (${f.octets} o, uid ${f.uid})`);
}
process.exit(0);
