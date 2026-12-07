// Emplacements de l'explorateur (01/12 soir, retours de l’utilisateur) : un seul surligné, PC rangé sans doublon.
// Fonctions pures de web/fichiers.js, sans navigateur.
import { rangerLieuxPC, lieuActif } from '../web/fichiers.js';
let ok = 0, ko = 0;
const t = (nom, v, d = '') => { if (v) { ok++; console.log('  ok  ', nom); } else { ko++; console.log('  ÉCHEC', nom, d); } };
const M = 'C:\\Users\\Camille';
const L = [{ nom: 'Dossier personnel', chemin: M }, { nom: 'Documents', chemin: M + '\\Documents' }, { nom: 'Bureau', chemin: M + '\\Desktop' }, { nom: 'Projets', chemin: M + '\\Documents\\Projets' },
  { nom: 'Disque C:', chemin: 'C:\\' }, { nom: 'Disque D:', chemin: 'D:\\' }, { nom: 'Téléchargements', chemin: M + '\\Downloads' }, { nom: 'Téléchargements', chemin: M.toLowerCase() + '\\downloads\\' }, { nom: 'Dossier de Jacquard', chemin: 'C:\\Users\\Camille\\Jacquard' }];
const r = rangerLieuxPC(L);
t('Accès rapide dans l’ordre de Windows (Bureau, Documents, Téléchargements, Projets, Jacquard, personnel)', JSON.stringify(r.rapides.map(x => x.nom)) === JSON.stringify(['Bureau', 'Documents', 'Téléchargements', 'Projets', 'Dossier de Jacquard', 'Dossier personnel']), JSON.stringify(r.rapides.map(x => x.nom)));
t('Disques à part (« Ce PC »)', JSON.stringify(r.disques.map(x => x.nom)) === '["Disque C:","Disque D:"]');
t('Pas de doublon (même chemin, casse ou barre finale différente)', r.rapides.filter(x => x.nom === 'Téléchargements').length === 1);
const c = [...r.rapides, ...r.disques].map(l => ({ cle: 'pc|' + l.chemin, lieu: 'pc', chemin: l.chemin }));
t('Dans Téléchargements : seul Téléchargements est actif (pas Dossier personnel ni Disque C:)', lieuActif(c, 'pc', M + '\\Downloads\\photos') === 'pc|' + M + '\\Downloads');
t('Dans le dossier personnel lui-même : Dossier personnel', lieuActif(c, 'pc', M) === 'pc|' + M);
t('Ailleurs sur C: : Disque C:', lieuActif(c, 'pc', 'C:\\Windows\\System32') === 'pc|C:\\');
t('« Documents2 » n’est pas dans « Documents »', lieuActif(c, 'pc', M + '\\Documents2') === 'pc|' + M);
t('Casse ignorée sous Windows', lieuActif(c, 'pc', M.toUpperCase() + '\\DOCUMENTS\\PROJETS\\x') === 'pc|' + M + '\\Documents\\Projets');
const n = [{ cle: 'nas-projets|', lieu: 'nas-projets', chemin: '' }, { cle: 'nas-projets|jacquard', lieu: 'nas-projets', chemin: 'jacquard' }, { cle: 'nas-suivi|', lieu: 'nas-suivi', chemin: '' }];
t('NAS : dans Projets/jacquard/x → le raccourci Projets Jacquard seul', lieuActif(n, 'nas-projets', 'jacquard/x') === 'nas-projets|jacquard');
t('NAS : Projets/jacquard2 → Projets', lieuActif(n, 'nas-projets', 'jacquard2') === 'nas-projets|');
t('NAS : autre lieu → le sien', lieuActif(n, 'nas-suivi', 'journal') === 'nas-suivi|');
console.log(`\n${ok} ok, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
