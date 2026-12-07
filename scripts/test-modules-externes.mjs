// Refonte du menu des modules (01/12) : modules externes (config/modules-externes.yaml), épingles par défaut, groupes du
// menu « Plus » et migration douce des épingles (Candidatures → Livrables seulement si rien n'a été changé à la main).
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { validerModules, lireModulesExternes } from '../server/modules-externes.mjs';
import { nettoyerOrdre } from '../server/ordre-barre.mjs';
import { EPINGLES_DEFAUT, GROUPES_NAV, migrerOrdreMenu } from '../web/barre-modifiable.js';

let ok = 0, ko = 0;
const check = (nom, cond, info = '') => { if (cond) { ok++; console.log('OK  ', nom); } else { ko++; console.log('ÉCHEC', nom, JSON.stringify(info)?.slice(0, 500)); } };
const RACINE = resolve(import.meta.dirname, '..');

// 1. Fichier du dépôt : lisible, sans erreur, Wealthfolio présent.
const reel = lireModulesExternes(RACINE);
check('config/modules-externes.yaml lisible, sans entrée écartée', reel.erreurs.length === 0 && reel.modules.length >= 1, reel);
const wf = reel.modules.find(m => m.id === 'wealthfolio');
check('Wealthfolio : nom, icône trend, url https Tailscale :8446, groupe perso, masqué de « Plus »', wf && wf.nom === 'Bourse (Wealthfolio)' && wf.masque_menu === true && wf.icone === 'trend' && wf.url.startsWith('https://nas.exemple.ts.net:8446') && wf.groupe === 'perso', wf);
check('Ids uniques dans le fichier du dépôt', new Set(reel.modules.map(m => m.id)).size === reel.modules.length);

// 2. Validation.
const v = validerModules([
  { id: 'a', nom: 'A', url: 'https://a.exemple' },
  { id: 'a', nom: 'A bis', url: 'https://b.exemple' },
  { id: 'js', url: 'javascript:alert(1)' },
  { id: 'fichier', url: 'file:///etc/passwd' },
  { id: 'cle', url: 'http://moi:secret@nas:8080' },
  { id: 'Majuscule', url: 'http://x' },
  { id: 'sansurl' },
  'texte',
  { id: 'b', url: 'http://100.64.0.10:18001', groupe: 'PRO', icone: 'chart' },
  { id: 'c', url: 'http://nas:18002', groupe: 'inconnu', icone: '<svg>' },
]);
check('Seules a, b, c passent', v.modules.map(m => m.id).join() === 'a,b,c', v);
check('Id en double refusé', v.erreurs.some(e => /double/.test(e)), v.erreurs);
check('javascript: et file: refusés (http/https seulement)', v.erreurs.filter(e => /http ou https/.test(e)).length >= 3, v.erreurs);
check('Identifiant dans l’url refusé', v.erreurs.some(e => /identifiant/.test(e)), v.erreurs);
check('Groupe normalisé (PRO → pro), inconnu → perso ; icône invalide → monitor', v.modules[1].groupe === 'pro' && v.modules[2].groupe === 'perso' && v.modules[2].icone === 'monitor' && v.modules[1].icone === 'chart', v.modules);
check('Wealthfolio : « ouvrir à part » vers l’accès direct :8088 (avec sa navigation)', wf && wf.url_apart === 'http://100.64.0.10:8088/', wf);
check('url_apart : http(s) sans identifiant, sinon ignorée avec une erreur', (r => r.modules[0].url_apart === 'https://a/' && !('url_apart' in r.modules[1]) && !('url_apart' in r.modules[2]) && r.erreurs.length === 2)(validerModules([{ id: 'a1', url: 'https://x', url_apart: 'https://a' }, { id: 'a2', url: 'https://x', url_apart: 'ftp://a' }, { id: 'a3', url: 'https://x', url_apart: 'https://u:p@a' }])));
check('masque_menu : vrai seulement si true strict', (r => r.modules[0].masque_menu === true && r.modules[1].masque_menu === false && r.modules[2].masque_menu === false)(validerModules([{ id: 'm1', url: 'https://x', masque_menu: true }, { id: 'm2', url: 'https://x', masque_menu: 'oui' }, { id: 'm3', url: 'https://x' }])));
check('Forme { modules: [...] } acceptée', validerModules({ modules: [{ id: 'x', url: 'https://x' }] }).modules.length === 1);
check('Fichier qui n’est pas une liste : erreur claire, aucune entrée', (r => !r.modules.length && r.erreurs.length === 1)(validerModules('du texte')));

// 3. Fichier absent ou YAML cassé : pas d'exception.
const d = mkdtempSync(join(tmpdir(), 'jacquard-modext-'));
check('Fichier absent : liste vide', lireModulesExternes(d).modules.length === 0);
mkdirSync(join(d, 'config')); writeFileSync(join(d, 'config', 'modules-externes.yaml'), '- id: [cassé\n  url: :');
check('YAML illisible : erreur, aucune exception', (r => !r.modules.length && /YAML/.test(r.erreurs[0] || ''))(lireModulesExternes(d)));

// 4. Épingles par défaut et groupes.
check('Épingles par défaut : Agents en cours, Fichiers, Messagerie, Livrables', EPINGLES_DEFAUT.join() === 'manager,fichiers,messagerie,livrables');
check('Groupes : Travail, Échanges, Perso, Pro (Pro = Candidatures, tout en bas)', GROUPES_NAV.map(g => g[0]).join() === 'Travail,Échanges,Perso,Pro' && GROUPES_NAV.at(-1)[2].join() === 'candidatures');
check('Livrables dans Travail', GROUPES_NAV[0][2].includes('livrables'));

// 5. Migration.
const IDS = ['manager', 'fichiers', 'carte', 'base', 'conversations', 'messagerie', 'personnes', 'images', 'livrables', 'bourse', 'usage', 'candidatures'];
const neuf = migrerOrdreMenu({ menu: 0, nav_masques: [] }, IDS);
check('Jamais rangé : épingles par défaut, Candidatures dans « Plus », menu 3', neuf.ordre.menu === 3 && IDS.filter(id => !neuf.ordre.nav_masques.includes(id)).join() === 'manager,fichiers,messagerie,livrables', neuf.ordre);
const V2 = ['carte', 'base', 'conversations', 'personnes', 'images', 'bourse', 'usage'];
const intact = migrerOrdreMenu({ menu: 2, nav_masques: [...V2] }, IDS);
check('Version 2 intacte : Candidatures → Plus, Livrables épinglé', intact.migre && intact.ordre.menu === 3 && intact.ordre.nav_masques.includes('candidatures') && !intact.ordre.nav_masques.includes('livrables'), intact.ordre);
const intact2 = migrerOrdreMenu({ menu: 2, nav_masques: [...V2, 'livrables'] }, IDS);
check('Version 2 intacte avec Livrables masqué : Livrables remonte', intact2.migre && !intact2.ordre.nav_masques.includes('livrables') && intact2.ordre.nav_masques.includes('candidatures'), intact2.ordre);
const bourse = migrerOrdreMenu({ menu: 2, nav_masques: V2.filter(x => x !== 'bourse') }, IDS);
check('Bourse épinglée à la main : rien ne bouge (menu 3 quand même)', !bourse.migre && bourse.ordre.menu === 3 && !bourse.ordre.nav_masques.includes('candidatures') && bourse.ordre.nav_masques.join() === V2.filter(x => x !== 'bourse').join(), bourse.ordre);
const manuel = migrerOrdreMenu({ menu: 2, nav_masques: [...V2], nav_manuel: true }, IDS);
check('nav_manuel posé : rien ne bouge', !manuel.migre && !manuel.ordre.nav_masques.includes('candidatures'), manuel.ordre);
const sansCand = migrerOrdreMenu({ menu: 2, nav_masques: [...V2, 'candidatures'] }, IDS);
check('Candidatures déjà retirée à la main : rien ne bouge', !sansCand.migre && sansCand.ordre.nav_masques.join() === [...V2, 'candidatures'].join(), sansCand.ordre);
const deja = migrerOrdreMenu({ menu: 3, nav_masques: [] }, IDS);
check('Déjà en version 3 : aucune écriture', !deja.change);
check('Ordre d’origine non modifié (copie)', (o => (migrerOrdreMenu(o, IDS), o.nav_masques.length === V2.length && o.menu === 2))({ menu: 2, nav_masques: [...V2] }));

// 6. Serveur : nav_manuel gardé, rien d'autre.
check('nettoyerOrdre garde nav_manuel (booléen strict)', nettoyerOrdre({ nav_manuel: true }).nav_manuel === true && nettoyerOrdre({ nav_manuel: 'oui' }).nav_manuel === false && nettoyerOrdre({ menu: 3 }).menu === 3);

console.log(`\n${ok} OK, ${ko} échec(s)`);
process.exit(ko ? 1 : 0);
