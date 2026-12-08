import { choixLocalRecent } from '../web/niveau-modele.js';
let ko = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'ÉCHEC ') + m); if (!c) ko++; };
ok(choixLocalRecent(1000, 2000) === true, 'un événement 1 s après le choix est ignoré');
ok(choixLocalRecent(1000, 20000) === false, 'bien après, le serveur reprend la main (autre appareil)');
ok(choixLocalRecent(0, 2000) === false && choixLocalRecent(undefined, 2000) === false, 'aucun choix local : rien d\'ignoré');
process.exit(ko ? 1 : 0);
